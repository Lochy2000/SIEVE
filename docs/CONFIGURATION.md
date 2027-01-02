# Sieve v0.1 — Configuration & Setup Guide

This document defines the workflow setup, required secrets, and `.github/sieve.yml` schema for configuring Sieve in a repository.

---

## 1. Quickstart and migration (R1)

Sieve is still a triage Action, not a full codebase reviewer. Start with the reviewed R1 release/commit when available. External users should pin that Action SHA and use a single workflow with separately permissioned jobs. Example: the repository's [sieve-triage.yml](../.github/workflows/sieve-triage.yml) is the self-dogfooding version (`uses: ./` after trusted `main` checkout). For an installation in another repository, remove those local checkout steps and replace `uses: ./` with `uses: Lochy2000/SIEVE@<reviewed-commit-sha>`. Keep the same `triage`, `placeholder` and `report` jobs, with `report` depending on `triage`, and set the report job's `dry-run: 'true'` on the first install. Only enable live publishing after verifying the output. Do not copy the repository's self-dogfooding `main` checkout into an external integration.

**Migration:** delete the obsolete `sieve-report.yml` `workflow_run` workflow rather than running it alongside this one. R1 no longer accepts unbound artifacts from older runs. The `decision.json` envelope contains version, repository id/name, issue or PR number, workflow run id/attempt, and PR base/head SHAs. The reporter derives the expected target from the same GitHub event, checks current state and snapshot, validates configured labels and the artifact shape, and edits only its own `github-actions[bot]` comments. Use the default Actions token for the reporter; other bot identities are not recognized for edit-in-place. The reporter publishes only advisory labels/comments, never approvals. Fork PRs and draft PRs are intentionally skipped until fork support is separately verified. Same-repository branches are trusted collaborator workflows; no PR code or install scripts should be executed in credentialed jobs. Existing Sieve CI runs independently with read-only permissions and no model secrets.

The triage job needs `contents: read`, a provider key for the selected System One backend, and optionally an explicitly configured Stage Two key/model if deeper analysis is desired. The current dogfooding workflow has no Stage Two key; it truthfully reports triage-only status. Do not add a key or enable paid calls until the owner has reviewed the provider and spend. Issues may use the configurable comment bot; PR summaries are deterministic.

---

## 2. Action Inputs (`action.yml`)

| Input | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `github-token` | Yes | `${{ github.token }}` | Triage job uses `contents: read`, `issues: read` and `pull-requests: read`; same-run report/placeholder jobs need `contents: read`, `issues: write` and `pull-requests: write`. |
| `mode` | No | `triage` | `triage` runs Stage 0–2 and writes a decision; `report` reads a decision artifact and applies it; `placeholder` posts a fixed "triaging..." comment that `report` later edits in place. Matches the workflow split described in §1. |
| `output-mode` | No | `direct` | `direct` applies labels/comments immediately (fine for the no-fork `issues` trigger); `artifact` writes `decision.json` instead, for handoff to the same-run report job. |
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

# Comment bot: optional cheap plain-English issue summary. PR summaries are deterministic.
# Reuses the same cloudflare-account-id/cloudflare-api-token inputs as the Clef provider
# (Workers AI's OpenAI-compatible endpoint, same Bearer token) - skipped automatically if
# either is missing, e.g. when system1-provider is set to typesafe.
comment_bot:
  enabled: true
  model: "@cf/ibm-granite/granite-4.0-h-micro"
```

---

## 4. Comment structure

Each supported target receives one owned bot comment. PRs show deterministic classification, estimated yes likelihood for binary questions, certainty in the chosen binary outcome, and class confidence (not a numerical risk severity). The footer uses the lowest normalized certainty. A low estimated test-gap likelihood does not trigger a warning. A separate status says triage-only, disabled, optional diff analysis, or analysis failure; a diff analysis is never presented as a completed repository-aware review. Snapshot SHA is displayed when reporting a PR. The comment marker and bot author must both match before an edit. Issue triage retains its optional narrative summary and checklist. Untrusted model output is displayed as advisory text, not executed or treated as authority.

---

## 5. Implementation Milestones (v0.1)

1. **Core Harness & Config Loader:** Scaffold TypeScript Action (`@actions/core`, `@actions/github`), implement base-branch `.github/sieve.yml` fetching, and validate config with `zod`.
2. **Stage 0 Preflight Engine:** Implement glob matching (`minimatch`) for `sensitive_paths`, diff line counting, and `trusted_authors` filtering with unit tests.
3. **System One Adapters:** Implement the Cloudflare `Clef` REST client and TypeSafe `Jev` client behind a shared `SystemOneProvider` interface.
4. **Issue & PR Pipelines:** Wire up Stage 1 typed schemas, confidence threshold branching, idempotent comment updates (via hidden HTML markers `<!-- sieve-triage -->`), and `$GITHUB_STEP_SUMMARY` reporting.
5. **Stage 2 Escalation:** Connect the OpenAI-compatible client for deep diff/issue analysis when `escalate_risk_levels` or `escalate_below_confidence` conditions trigger.
