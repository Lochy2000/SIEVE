# Sieve v0.1 — Architecture & Technical Design

**Sieve** is a drop-in GitHub Action that uses a two-stage **System One → System Two** AI pipeline to triage both incoming **Issues** and **Pull Requests**.

Instead of running an expensive, slow Large Language Model (LLM) on every repository event, Sieve evaluates incoming payloads against a fast, calibrated **System One** decision model (Cloudflare `Clef` or TypeSafe `Jev`) first. It handles routine labeling, reproducibility checks, and spam filtering in milliseconds using typed outputs, and only wakes up a **System Two** reasoning LLM when high risk, architectural complexity, or low classification confidence warrants deeper analysis.

---


## 1. Core Pipeline Architecture

Every triggered webhook event passes through three sequential stages:

```text
GitHub Webhook (issues / same-repository pull_request)
       │
       ▼
┌──────────────────────────────────────────────────────────┐
│ STAGE 0: Deterministic Pre-Flight & Hard Rules (0ms)     │
│ • Load .github/sieve.yml from default branch (main)         │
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
│ • Optional issue summaries; deterministic PR status           │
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

### Comment presentation (R1)

PR summaries are deterministic to avoid conflating risk classification confidence and Noul estimated yes probability. The artifact includes explicit review status: triage-only, triage disabled, optional diff analysis completed, or analysis failed. Even a completed optional diff analysis is not a full codebase review. Binary certainty is `max(p, 1-p)`; raw `p` still determines flags. The issue-only optional comment bot retains its original inexpensive provider with fallback. Reports show the reviewed PR head, and write operations only use the trusted event's target.

## 2. Security model & untrusted input handling (R1)

The first release used separate `pull_request` and `workflow_run` workflows. R1 replaces the cross-run report handoff with separately permissioned jobs in the same workflow event/run/attempt so the report job can independently bind the artifact to that event. This supports owner-controlled same-repository PRs only, plus ordinary issue events; forks are unsupported and skipped. A same-repository write collaborator is trusted to change workflow files; do not extend this design to less trusted actors or run untrusted PR code with credentials. See [GitHub secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use).

- **Triage:** runs the trusted main checkout in the self-dogfood repo, API reads only. Uses the configured model key; an optional System Two request is bounded, advisory and explicitly reports incomplete on failure. Issue and PR scope comes from event metadata.
- **Artifact:** versioned strict JSON, limited size, includes repo identity, same workflow run id/attempt, trusted issue/PR number and PR base/head SHA. Older unbound artifacts and `workflow_run` report events are rejected.
- **Reporter:** same-run job with limited GitHub write permissions, no provider keys. Derives the target independently, validates artifact identity, current open/non-draft state and exact base/head, configured labels, and bot comment ownership before applying a report. A current-head check is not atomic with the subsequent API write, so the exact snapshot is also displayed. No auto-approve, auto-merge, code execution or arbitrary model-produced actions.
- **Placeholder:** only trusted event number, no model content; never edits a foreign marker. **CI:** separate model-free test/typecheck/build on hosted ephemeral no-secret, read-only runner. This is the only job that builds PR code, not a reviewer with secrets or write privileges.

All external source text remains untrusted data; wrapping content is not a guarantee of injection resistance. R2 will implement more precise coverage and immutable source context. Live same-repository Action migration and fork handling require further verification; see [R1 evidence](evidence/R1.md). For external installation follow [configuration](CONFIGURATION.md), not the deleted `sieve-report.yml` quickstart. A future fork architecture requires a separate security design and verification.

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
  * [GitHub Changelog: `pull_request_target` blocked by default in public repos (2026-12-02)](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/) — background to the original workflow decision; R1 uses same-event reporting.
  * [GitHub Docs: Job Summaries (`$GITHUB_STEP_SUMMARY`)](https://docs.github.com/en/actions/writing-workflows/choosing-what-your-workflow-does/workflow-commands-for-github-actions#adding-a-job-summary)
* **System One & System Two Model Docs:**
  * [Cloudflare Workers AI REST API Documentation](https://developers.cloudflare.com/api/resources/ai/methods/run/)
  * [Cloudflare Blog: Clef Decision Models](https://blog.cloudflare.com/clef-decision-models/)
  * [TypeSafe AI: System One Concepts & API](https://docs.typesafe.ai/concepts/system-one)
  * [Stanford HAI: What is a System One Model?](https://hai.stanford.edu/ai-definitions/what-is-a-system-one-model)
