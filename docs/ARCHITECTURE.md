# Sieve v0.1 — Architecture & Technical Design

**Sieve** is a drop-in GitHub Action that uses a two-stage **System One → System Two** AI pipeline to triage both incoming **Issues** and **Pull Requests**.

Instead of running an expensive, slow Large Language Model (LLM) on every repository event, Sieve evaluates incoming payloads against a fast, calibrated **System One** decision model (Cloudflare `Clef` or TypeSafe `Jev`) first. It handles routine labeling, reproducibility checks, and spam filtering in milliseconds using typed outputs, and only wakes up a **System Two** reasoning LLM when high risk, architectural complexity, or low classification confidence warrants deeper analysis.

---


## 1. Core Pipeline Architecture

Every triggered webhook event passes through three sequential stages:

```text
GitHub Webhook (issues / pull_request_target)
       │
       ▼
┌──────────────────────────────────────────────────────────┐
│ STAGE 0: Deterministic Pre-Flight & Hard Rules (0ms)     │
│ • Load .github/sieve.yml from base branch (main)         │
│ • Check path rules (.github/workflows/*, lockfiles)      │
│ • Check diff size thresholds & trusted author allowlists │
└──────┬───────────────────────────────────────────────────┘
       │ (Pass to System One)
       ▼
┌──────────────────────────────────────────────────────────┐
│ STAGE 1: System One Decision Gate (~100–200ms)           │
│ • Provider: Cloudflare Clef (@cf/cloudflare/clef-flash)  │
│   or TypeSafe AI Jev (/v1/systemone)                     │
│ • Evaluates typed schema in parallel (Choice/Score/Bool) │
└──────┬─────────────────────┬─────────────────────────┬───┘
       │                     │                         │
 [Routine / Low Risk]  [Needs Info / Slop]   [High Risk / Low Conf]
       │                     │                         │
       ▼                     ▼                         ▼
 Apply labels &        Post templated          ┌──────────────────────────┐
 exit (0 LLM tokens)   checklist / label       │ STAGE 2: System Two LLM  │
                       & exit (0 LLM tokens)   │ • OpenAI-compatible SDK  │
                                               │ • Deep diff / root-cause │
                                               │   analysis & review      │
                                               └──────────────────────────┘
       │                     │                         │
       └─────────────────────┴─────────────────────────┘
                              ▼
┌──────────────────────────────────────────────────────────┐
│ COMMENT BOT: plain-English summary (~0.8 Neurons/call)   │
│ • Cheap Workers AI model (granite-4.0-h-micro), OpenAI-  │
│   compatible endpoint, reuses the Stage 2 client class   │
│ • Runs on every decision, not just escalations           │
└──────┬───────────────────────────────────────────────────┘
       │
       ▼
   Single PR/issue comment, edited in place (CodeRabbit-style):
   a fixed "🔍 Sieve is triaging this..." placeholder posted
   immediately, then replaced with the bot's summary + a
   collapsible "Decision details" block once triage finishes.
```
 
![arch-diagram.png](../arch-diagram.png)


### Stage 0: Deterministic Pre-Flight Rules
Hard rules execute in TypeScript before any external API call is made:
* **Base-Branch Config Loading:** `.github/sieve.yml` is fetched strictly from the repository's default branch (`base.ref`) via the GitHub API to prevent untrusted PR branches from altering routing thresholds or escalation rules.
* **Sensitive Path Overrides:** Any PR modifying `.github/workflows/`, security policies, or dependency lockfiles (`package-lock.json`, `Cargo.lock`, etc.) is automatically tagged `needs-human-review` and bypasses auto-approval paths.
* **Size & Rate Guards:** Diffs exceeding configurable line/file limits (e.g., `> 1,000` changed lines) are tagged `large-pr` and truncated cleanly before model evaluation.
* **Author Allowlists:** Known maintainers and bots (e.g., `dependabot[bot]`, `renovate[bot]`) bypass low-effort/spam classification checks.

### Stage 1: System One Decision Gate
The payload (title, body, file tree, and truncated diff) is sent to a System One provider alongside a bounded schema of typed questions.

* **Cloudflare Workers AI (`Clef` / `Clef-flash`):** Called directly via the Cloudflare REST API (`https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/@cf/cloudflare/clef-flash`) with zero external Worker deployment required. `clef-flash` has a **24,576-token context window shared between media inputs and questions** — the truncated diff/file-tree sent to Stage 1 must fit inside that budget, separate from Stage 2's larger `max_diff_tokens` allowance.
* **TypeSafe AI (`Jev`):** Pluggable adapter targeting `POST https://api.typesafe.ai/v1/systemone`, supporting `Choice`, `Score` (criteria-array-driven, see note above), and `Noul` (boolean) primitives. Cloudflare advertises Clef as schema-compatible with Jev, so both adapters can share request-building logic behind the common `SystemOneProvider` interface. **Clef-flash is the recommended default** — no separate vendor account beyond Cloudflare, lower cost (~$0.038/M input tokens vs. Jev), and far lower median latency (~39ms vs. ~524ms for Jev).

> **Note on `Score`:** Jev/Clef's `Score` primitive isn't a fixed numeric range — it's driven by
> however many ordered `criteria` strings you supply in the request (e.g. 5 criteria descriptions
> yields a 5-point scale). The `1–5` ranges below describe the number of criteria Sieve sends, not
> a hardcoded scale on the provider side.
>
> **Note on `Choice`:** a documented hard limit on option count (sometimes cited as 255) was not
> confirmed against either provider's current docs/SDK. Treat it as unverified; Sieve's default
> subsystem lists are well under any plausible limit.

#### Default Issue Schema
| Question Key | Primitive Type | Purpose |
| :--- | :--- | :--- |
| `issue_type` | `Choice` (`bug`, `feature_request`, `question`, `docs`) | Applies primary category label |
| `reproducibility` | `Score` (5 criteria, scored `1–5`) | Detects missing logs, versions, or reproduction steps |
| `urgency` | `Score` (5 criteria, scored `1–5`) | Flags production-breaking regressions |
| `subsystem` | `Choice` (user-defined from config) | Routes to subsystem labels / `CODEOWNERS` |

#### Default Pull Request Schema
| Question Key | Primitive Type | Purpose |
| :--- | :--- | :--- |
| `risk_level` | `Choice` (`trivial`, `localized`, `architectural`, `security`) | Gates System Two escalation |
| `is_low_effort` | `Boolean` (`Noul`) | Flags empty descriptions, typo-farming, or unreviewed dumps |
| `missing_tests` | `Boolean` (`Noul`) | Checks if logic changes lack corresponding test updates |
| `subsystem` | `Choice` (user-defined from config) | Applies module labels |

### Stage 2: Conditional System Two Escalation
Stage 2 is triggered **only** when one of the following conditions is met:
1. `risk_level` is `architectural` or `security` with confidence $\ge 	au_{	ext{escalate}}$.
2. `urgency >= 4` on a verified bug report (`reproducibility >= 3`).
3. Any primary Stage 1 decision returns a calibrated probability **below** the confidence threshold (e.g., `< 0.80`), indicating ambiguity that requires reasoning.

When triggered, Sieve invokes an OpenAI-compatible chat completions endpoint (supporting OpenAI, Anthropic via OpenRouter/proxy, or Cloudflare Workers AI LLMs) with a structured system prompt pre-seeded with the Stage 1 findings.

### Comment Bot: a CodeRabbit-style summary, for near-zero added cost
A successful Stage 1-only decision used to apply a bare label with no explanation. The comment
bot step closes that gap on **every** triage (not just Stage 2 escalations) without adding a
second expensive LLM call: it reuses the same `OpenAiCompatProvider` class Stage 2 uses, pointed
instead at Workers AI's OpenAI-compatible endpoint (`.../ai/v1/chat/completions`, same Bearer
token as Clef) and a very cheap model (`@cf/ibm-granite/granite-4.0-h-micro`, ≈0.8 Neurons per
call — well inside Workers AI's 10,000 Neurons/day free tier). It turns the raw Stage 1/2 output
into 2-3 plain-English sentences (`Decision.botSummary`), with a deterministic templated fallback
if the call fails or returns empty content, so a flaky or unconfigured bot step never breaks the
core triage pipeline.

The comment itself follows CodeRabbit's actual mechanics (confirmed against CodeRabbit's own
docs, not assumed): one comment per PR/issue, edited in place rather than streamed token-by-token
(GitHub comments can't stream). A write-permitted job posts a fixed placeholder string
("🔍 Sieve is triaging this...") the moment the event fires; once Stage 0-2 finish, the same
idempotent comment-marker logic (`<!-- sieve-triage -->`) that already powered Sieve's comments
edits that placeholder into the bot summary plus a collapsible `<details><summary>Decision
details</summary>` block (classification, labels, confidence table) — two states, not real
streaming, matching CodeRabbit's own UX under the hood.

---

## 2. Security Model & Untrusted Input Handling

As of **2026-12-02**, GitHub blocks `pull_request_target` by default on public repositories unless a maintainer explicitly configures an Actions event policy to allow it. Since Sieve is meant to be a zero-setup, drop-in Action for exactly the audience most affected (public-repo OSS maintainers), it does **not** rely on `pull_request_target`. Instead it uses the standard safe **two-workflow split**, which needs no policy opt-in and keeps privileged and untrusted code fully separated:

* **Workflow A — `sieve-triage.yml` (trigger: `pull_request`, no secrets):** Runs with the default read-only, no-secrets token. Never checks out fork code — all diff and file metadata is retrieved read-only via the GitHub REST API (`octokit.rest.pulls.get` / `listFiles`). Runs Stage 0, Stage 1, and (if escalated) Stage 2, then writes its decision — labels, comment body, confidence scores, and the **PR number** — to a JSON file uploaded via `actions/upload-artifact`.
* **Workflow B — `sieve-report.yml` (trigger: `workflow_run`, triggered on Workflow A's completion):** Runs in the base repository's trusted context with a write token. Downloads Workflow A's artifact via `actions/download-artifact` and treats its contents strictly as **data, never code** — the PR number is validated as an integer before use, and nothing from the artifact is executed, evaluated, or passed to a shell. It then applies labels and posts/updates the comment using `github-token`.
* **`placeholder` job (same `sieve-triage.yml` file, same triggers as Workflow A):** The one job that's given write permission (`issues: write`, `pull-requests: write`) directly on the untrusted `pull_request`/`issues` trigger, rather than going through the `workflow_run` handoff. This is safe specifically because it never reads diff content, PR title/body text, or anything else attacker-influenced — it only reads the numeric issue/PR number GitHub itself attaches to the event, and posts one fixed string. It exists purely so a "triaging..." comment appears immediately, ahead of Workflow B's eventual edit-in-place reveal.

Issue triage has no fork-trust boundary to cross and keeps using a single workflow on the plain `issues` trigger.

Additional isolation rules, unchanged by the above:

1. **No Checkout of Untrusted Code:** Neither workflow executes `actions/checkout` on `github.event.pull_request.head.sha`.
2. **Data-Only Delimiters:** Untrusted user text (issue bodies, PR descriptions, diff hunks) is wrapped in explicit XML boundary tags (`<untrusted_pr_diff>...</untrusted_pr_diff>`) when passed to Stage 1 or Stage 2 models.
3. **No Auto-Merge Authority:** Sieve applies advisory labels and posts review comments; it never approves PRs or triggers merges.
4. **Dry-Run Mode (`dry-run: true`):** Evaluates the full pipeline and writes the exact decisions, confidence scores, and token savings to `$GITHUB_STEP_SUMMARY` without mutating issues, PRs, or labels.

---

## 3. Repository Directory Structure

```text
sieve/
├── action.yml                  # GitHub Action metadata, inputs, and outputs
├── package.json                # TypeScript dependencies (@actions/core, @actions/github, zod)
├── tsconfig.json
├── src/
│   ├── main.ts                 # Entrypoint: event routing & error handling
│   ├── config.ts               # Base-branch YAML loader & Zod schema validator
│   ├── preflight.ts            # Stage 0 deterministic path, size, and author rules
│   ├── decision.ts             # Decision type + artifact read/write (data-only validation)
│   ├── comment-bot.ts          # Cheap plain-English summary of a Decision (M8)
│   ├── comment-template.ts     # Pure comment-body builder (summary + collapsible details)
│   ├── providers/
│   │   ├── types.ts            # Unified SystemOneProvider & SystemTwoProvider interfaces
│   │   ├── clef.ts             # Cloudflare Workers AI Clef REST adapter
│   │   ├── jev.ts              # TypeSafe AI Jev REST adapter
│   │   └── openai-compat.ts    # Stage 2 LLM + comment-bot client (OpenAI / OpenRouter / Workers AI)
│   ├── pipelines/
│   │   ├── issue-triage.ts     # Issue evaluation, templates, and escalation logic
│   │   └── pr-triage.ts        # PR diff fetching, risk gating, and review escalation
│   └── github/
│       ├── context.ts          # Read-only Octokit fetchers for diffs, files, and issues
│       └── reporter.ts         # Label sync, idempotent comment updater (+ placeholder), Step Summary
├── tests/
│   ├── preflight.test.ts
│   ├── routing.test.ts
│   └── fixtures/               # Recorded webhook payloads & stubbed System One responses
└── docs/
    ├── ARCHITECTURE.md
    └── CONFIGURATION.md
```

---

## 4. Reference Documentation & Links

* **GitHub Actions Toolkit & Security:**
  * [GitHub Actions TypeScript Action Template](https://github.com/actions/typescript-action)
  * [GitHub Docs: Keeping your GitHub Actions and workflows secure (`pull_request_target`)](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions)
  * [GitHub Changelog: `pull_request_target` blocked by default in public repos (2026-12-02)](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/) — the reason Sieve uses the `pull_request` + `workflow_run` split instead.
  * [GitHub Docs: Job Summaries (`$GITHUB_STEP_SUMMARY`)](https://docs.github.com/en/actions/writing-workflows/choosing-what-your-workflow-does/workflow-commands-for-github-actions#adding-a-job-summary)
* **System One & System Two Model Docs:**
  * [Cloudflare Workers AI REST API Documentation](https://developers.cloudflare.com/api/resources/ai/methods/run/)
  * [Cloudflare Blog: Clef Decision Models](https://blog.cloudflare.com/clef-decision-models/)
  * [TypeSafe AI: System One Concepts & API](https://docs.typesafe.ai/concepts/system-one)
  * [Stanford HAI: What is a System One Model?](https://hai.stanford.edu/ai-definitions/what-is-a-system-one-model)
