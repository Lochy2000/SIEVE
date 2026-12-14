# Sieve v0.1 — Configuration & Setup Guide

This document defines the workflow setup, required secrets, and `.github/sieve.yml` schema for configuring Sieve in a repository.

---

## 1. Quickstart Workflows

GitHub blocks `pull_request_target` by default on public repos as of 2026-12-02 unless a maintainer
explicitly opts in via an Actions event policy. To stay truly drop-in (no policy changes required),
Sieve splits PR triage across **two workflow files** using the standard safe `pull_request` +
`workflow_run` + artifact-handoff pattern. Issue triage has no fork-trust boundary and runs in a
single step within the first file.

### `.github/workflows/sieve-triage.yml` (untrusted, no secrets, does the AI work)

```yaml
name: Sieve Triage

on:
  issues:
    types: [opened, edited]
  pull_request:
    types: [opened, synchronize, ready_for_review]

permissions:
  contents: read

jobs:
  triage:
    runs-on: ubuntu-latest
    if: github.event_name == 'issues' || github.event.pull_request.draft == false
    steps:
      - name: Run Sieve Triage Gate
        id: sieve
        uses: your-org/sieve@v0.1.0
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          system1-provider: cloudflare # 'cloudflare' or 'typesafe'
          cloudflare-account-id: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          cloudflare-api-token: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          # Optional: only required if Stage 2 escalation is enabled. Any OpenAI-compatible
          # endpoint works (OpenAI, OpenRouter, ...); shown here reusing the same Cloudflare
          # account/token above via Workers AI's OpenAI-compatible endpoint, so Stage 2 stays
          # within the free daily Neuron allowance instead of needing a separate paid key.
          llm-base-url: https://api.cloudflare.com/client/v4/accounts/${{ secrets.CLOUDFLARE_ACCOUNT_ID }}/ai/v1
          llm-api-key: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          llm-model: "@cf/meta/llama-3.1-8b-instruct"
          dry-run: "false"
          # Writes decision.json (labels, comment body, confidence, PR number) instead of
          # calling the GitHub write APIs directly, since this job has no write token.
          output-mode: artifact
      - name: Upload decision artifact
        uses: actions/upload-artifact@v4
        with:
          name: sieve-decision
          path: decision.json

  # Fires on the same trigger as `triage` above, but only ever reads the numeric issue/PR
  # number GitHub attaches to the event - never diff/title/body content - so it's safe to give
  # it write permission directly instead of going through the workflow_run handoff.
  placeholder:
    runs-on: ubuntu-latest
    if: github.event_name == 'issues' || github.event.pull_request.draft == false
    permissions:
      contents: read
      issues: write
      pull-requests: write
    steps:
      - name: Post "triaging" placeholder comment
        uses: your-org/sieve@v0.1.0
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          mode: placeholder
```

This placeholder job posts a fixed "🔍 Sieve is triaging this..." comment immediately, tagged with
the same `<!-- sieve-triage -->` marker `sieve-report.yml` looks for — so the report job below
edits that comment in place with the real summary instead of posting a second one (CodeRabbit-style:
one comment, revealed in two states, not streamed).

### `.github/workflows/sieve-report.yml` (trusted, has write token, applies decisions)

```yaml
name: Sieve Report

on:
  workflow_run:
    workflows: ["Sieve Triage"]
    types: [completed]

permissions:
  issues: write
  pull-requests: write

jobs:
  report:
    runs-on: ubuntu-latest
    if: github.event.workflow_run.conclusion == 'success'
    steps:
      - name: Download decision artifact
        uses: actions/download-artifact@v4
        with:
          name: sieve-decision
          run-id: ${{ github.event.workflow_run.id }}
          github-token: ${{ secrets.GITHUB_TOKEN }}
      - name: Apply Sieve decision
        uses: your-org/sieve@v0.1.0
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          mode: report
          decision-file: decision.json
```

`decision.json` is treated as **data only**: the report job validates the PR/issue number it
contains is an integer before calling any GitHub API with it, and never executes or evaluates its
contents.

---

## 2. Action Inputs (`action.yml`)

| Input | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `github-token` | Yes | `${{ github.token }}` | In `sieve-triage.yml`, only needs `contents: read` (read-only metadata/diff fetch). In `sieve-report.yml`, needs `issues: write` and `pull-requests: write` to apply labels/comments. |
| `mode` | No | `triage` | `triage` runs Stage 0–2 and writes a decision; `report` reads a decision artifact and applies it; `placeholder` posts a fixed "triaging..." comment that `report` later edits in place. Matches the workflow split described in §1. |
| `output-mode` | No | `direct` | `direct` applies labels/comments immediately (fine for the no-fork `issues` trigger); `artifact` writes `decision.json` instead, for handoff to `sieve-report.yml`. |
| `decision-file` | Conditional | `decision.json` | Path to the decision file; required when `mode: report`. |
| `config-path` | No | `.github/sieve.yml` | Path to configuration file on the repository's default branch. |
| `system1-provider` | No | `cloudflare` | System One backend (`cloudflare` for Clef, `typesafe` for Jev). Clef-flash is the recommended default — cheaper and far lower latency than Jev; see `ARCHITECTURE.md` §1. |
| `system1-model` | No | `@cf/cloudflare/clef-flash` | Pinned System One model identifier. |
| `cloudflare-account-id` | Conditional | — | Required when `system1-provider` is `cloudflare`. |
| `cloudflare-api-token` | Conditional | — | Cloudflare API token with both `Workers AI - Read` and `Workers AI - Edit` permissions (the dashboard's "Create a Workers AI API Token" template on the Workers AI page sets this up correctly). |
| `typesafe-api-key` | Conditional | — | Required when `system1-provider` is `typesafe`. |
| `llm-base-url` | No | `https://api.openai.com/v1` | Any OpenAI-compatible base URL (OpenAI, OpenRouter, Workers AI). |
| `llm-api-key` | No | — | API key for Stage 2 System Two escalations. |
| `llm-model` | No | `gpt-4o-mini` | Model ID used when Stage 2 escalation triggers. |
| `dry-run` | No | `false` | If `true`, logs decisions to Job Summary without modifying GitHub. |

---

## 3. Repository Configuration (`.github/sieve.yml`)

Sieve reads `.github/sieve.yml` from the repository's default branch (`main`) to customize subsystems, confidence thresholds, hard rules, and escalation behavior.

```yaml
version: 1

# Subsystems mapped to GitHub labels
subsystems:
  - name: api
    label: "area: api"
    description: "REST endpoints, request validation, and serialization"
  - name: auth
    label: "area: auth"
    description: "Authentication, OAuth, sessions, and permissions"
  - name: ui
    label: "area: ui"
    description: "Frontend components, styling, and client state"
  - name: docs
    label: "area: docs"
    description: "Markdown documentation, guides, and inline comments"

# Stage 0: Deterministic hard rules (evaluated before any AI call)
preflight:
  trusted_authors:
    - "dependabot[bot]"
    - "renovate[bot]"
  sensitive_paths:
    - ".github/workflows/**"
    - "src/auth/**"
    - "**/package-lock.json"
  max_diff_lines: 1200
  oversized_label: "size: large"
  sensitive_label: "needs-human-review"
  # Clef-flash's context window is 24,576 tokens, shared between the diff/file-tree
  # and the question schema itself — keep this well under that cap. This is separate
  # from escalation.max_diff_tokens below, which only bounds the larger Stage 2 LLM call.
  max_diff_tokens_system1: 8000

# Stage 1: System One confidence thresholds
thresholds:
  # Minimum probability required to auto-apply a label without escalating
  min_confidence: 0.80
  # Escalate to Stage 2 LLM if any decision falls below this score
  escalate_below_confidence: 0.72

# Issue-specific triage rules
issues:
  enabled: true
  min_reproducibility_score: 3
  needs_info_label: "needs-repro"
  needs_info_comment: |
    Thanks for opening this issue! To help us investigate quickly, please reply with:
    - **Version / Environment** (OS, runtime, and package version)
    - **Minimal reproduction steps** or a code snippet
    - **Full error logs / stack trace**

# Pull Request-specific triage rules
pull_requests:
  enabled: true
  flag_low_effort: true
  low_effort_label: "needs-context"
  flag_missing_tests: true
  missing_tests_label: "needs-tests"
  # Risk levels that automatically trigger Stage 2 LLM deep review
  escalate_risk_levels:
    - "architectural"
    - "security"

# Stage 2: System Two LLM escalation settings
escalation:
  enabled: true
  max_diff_tokens: 12000
  post_review_comment: true
  include_telemetry_footer: true

# Comment bot: cheap plain-English summary posted on every triage, not just escalations.
# Reuses the same cloudflare-account-id/cloudflare-api-token inputs as the Clef provider
# (Workers AI's OpenAI-compatible endpoint, same Bearer token) - skipped automatically if
# either is missing, e.g. when system1-provider is set to typesafe.
comment_bot:
  enabled: true
  model: "@cf/ibm-granite/granite-4.0-h-micro"
```

---

## 4. Comment Structure & Telemetry Footer Format

Every triage posts (or edits in place) exactly one comment, built in this order: the comment
bot's 2-3 sentence plain-English summary → any Stage 2 deep-review text → a collapsible
`<details><summary>Decision details</summary>` block (classification, labels, confidence table)
→ the telemetry footer below, if enabled.

When `include_telemetry_footer: true` is enabled, Sieve appends a single-line execution summary:

```markdown
---
<sub>Triaged by **Sieve** (`clef-flash`) in 124ms · Confidence: `0.94` · Escalated to LLM: **No**</sub>
```

---

## 5. Implementation Milestones (v0.1)

1. **Core Harness & Config Loader:** Scaffold TypeScript Action (`@actions/core`, `@actions/github`), implement base-branch `.github/sieve.yml` fetching, and validate config with `zod`.
2. **Stage 0 Preflight Engine:** Implement glob matching (`minimatch`) for `sensitive_paths`, diff line counting, and `trusted_authors` filtering with unit tests.
3. **System One Adapters:** Implement the Cloudflare `Clef` REST client and TypeSafe `Jev` client behind a shared `SystemOneProvider` interface.
4. **Issue & PR Pipelines:** Wire up Stage 1 typed schemas, confidence threshold branching, idempotent comment updates (via hidden HTML markers `<!-- sieve-triage -->`), and `$GITHUB_STEP_SUMMARY` reporting.
5. **Stage 2 Escalation:** Connect the OpenAI-compatible client for deep diff/issue analysis when `escalate_risk_levels` or `escalate_below_confidence` conditions trigger.
