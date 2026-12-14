# Sieve — Where We're At & Where We're Going

This is the informal companion to `ARCHITECTURE.md` and `CONFIGURATION.md` (the formal specs).
Think of it as the project dev log: what Sieve is trying to do, what's actually built and
verified so far, what's still a guess, and the milestones that'll take us from "prototype that
works on my machine" to "thing other people can install on their repo."

---

## The goal, in plain terms

GitHub bots that triage issues/PRs with an LLM are everywhere now, but most of them call the LLM
on *every single event* — every issue opened, every PR pushed. That's slow and burns tokens on
things a much cheaper model could handle: "is this a bug or a question," "does this PR touch
something risky," "did this person even fill in the template."

Sieve's bet: run a **fast, cheap, typed "System One" decision model** first (Cloudflare's
Clef-flash, or TypeSafe's Jev) on every event, and only wake up an actual LLM ("System Two") for
the minority of cases that are genuinely ambiguous, high-risk, or high-urgency. Most events never
touch an LLM at all. It's a GitHub Action, not a hosted service — drop two workflow files in a
repo and it runs.

Whether this is *useful enough* to be worth using over existing LLM-triage bots is still an open
question — see "Honest open questions" at the bottom.

---

## Requirements to actually run/test this

- **Node 20+** and npm (what we're building with).
- **A Cloudflare account** with Workers AI access, for the default System One provider (Clef-flash).
  You already have this set up — see `.env.example` for the two values it needs.
- *Optional:* a **TypeSafe AI** account/API key if you want to test the Jev provider instead of
  or alongside Clef-flash.
- *Optional:* an **OpenAI-compatible API key** (OpenAI, OpenRouter, etc.) to test Stage 2
  escalation — this is the only part of the pipeline that costs real LLM money.
- **A real GitHub repo** to install the Action on and test against real issues/PRs — we're using
  this repo itself (`Lochy2000/SIEVE`) rather than a separate throwaway one.

---

## What's actually built and verified so far

**Research & design (done):** Confirmed Clef/Clef-flash (Cloudflare) and Jev (TypeSafe) are real,
recently-shipped products — not vaporware. Found that GitHub started blocking `pull_request_target`
by default on public repos as of 2026-12-02, which would've broken Sieve's original PR-triage
design, so we redesigned around the standard `pull_request` + `workflow_run` + artifact-handoff
pattern instead (see `ARCHITECTURE.md` §2).

**Core pipeline code (done, unit-tested, and now confirmed running as a real Action for issues):**
- Stage 0 preflight rules (trusted authors, sensitive paths, oversized diffs) — `src/preflight.ts`
- Config loading + validation against `.github/sieve.yml` — `src/config.ts`
- Stage 1 providers for both Clef and Jev, sharing one response parser — `src/providers/`
- Stage 2 OpenAI-compatible escalation client — `src/providers/openai-compat.ts`
- Issue and PR triage pipelines (the actual decision logic + escalation rules) — `src/pipelines/`
- GitHub fetchers + reporter (labels, idempotent comments, dry-run summary) — `src/github/`
- 35 unit tests across all of the above, `tsc --noEmit` clean, bundles via esbuild.

**Verified against the real world :** Ran a smoke test against the actual
Clef-flash API. It caught two real bugs in our assumptions — Cloudflare wraps every response in
a `{result, success, errors, messages}` envelope, and a `score` answer's `probabilities` field is
keyed by stringified index (`"0"`, `"1"`, ...) rather than being a plain array. Both are fixed now,
and a second live run confirmed the parser handles real responses correctly.

**Not done / not verified yet:**
- The Jev (TypeSafe) provider has never been called against the real API — only Clef-flash has.
- Stage 2 (the actual LLM escalation call) has never been tested against a real provider.
- Nothing has been tested from an actual fork PR — the specific threat model the two-workflow
  split exists for.

**Verified since the above was written:** the `pull_request` + `workflow_run` artifact handoff,
real label/comment posting (PR #3), and the full M8 comment-bot pipeline (placeholder → reveal,
bot summary + decision details + telemetry footer, PR #16) have all now run for real on
`Lochy2000/SIEVE` — see M4b and M8 below.

---

## Useful links (things we actually read while building this)

- [Cloudflare Workers AI — clef-flash model docs](https://developers.cloudflare.com/workers-ai/models/clef-flash/)
- [Cloudflare blog — Introducing Clef](https://blog.cloudflare.com/clef-decision-models)
- [Cloudflare Workers AI — REST API quickstart](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) (this is where the "Create a Workers AI API Token" flow lives)
- [TypeSafe AI — Jev quickstart](https://docs.typesafe.ai/introduction/quickstart)
- [GitHub changelog — `pull_request_target` blocked by default (2026-12-02)](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/)
- [GitHub docs — security hardening for GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions)
- [`actions/upload-artifact`](https://github.com/actions/upload-artifact) / [`actions/download-artifact`](https://github.com/actions/download-artifact) — the two actions our workflow-handoff pattern depends on
- [`actions/toolkit`](https://github.com/actions/toolkit) — source for `@actions/core` and `@actions/github`, useful when an input/output behaves unexpectedly
- [Zod docs](https://zod.dev) — what validates both `sieve.yml` config and the raw API responses
- [Vitest docs](https://vitest.dev) / [esbuild docs](https://esbuild.github.io) — our test runner and bundler

---

## Milestones

Rough checklist, roughly in order. Each one bakes in its own testing step rather than leaving
testing as a separate phase at the end.

- [x] **M0 — Validate the idea.** Confirm the underlying tech is real, catch outdated assumptions
      before writing code. *(Test: research, cross-checked against live docs — done.)*
- [x] **M1 — Build the core pipeline.** Stage 0/1/2 logic, config, providers, pipelines, GitHub
      I/O. *(Test: 35 unit tests + typecheck + build, all offline/mocked — done.)*
- [x] **M2 — Verify Stage 1 against the real Clef-flash API.** *(Test: `npm run smoke:clef`,
      fixed two real bugs it found — done.)*
- [ ] **M3 — (deprioritized/optional) Verify Stage 1 against the real Jev API.** Decided this isn't
      worth doing unless someone actually needs the TypeSafe path: Jev has no free tier (billed per
      input token, no documented monthly allowance), needs its own separate paid vendor account,
      and from research is ~524ms median latency vs. Clef-flash's ~39ms — strictly worse on cost,
      setup friction, and speed, with no evidence it classifies any better. Clef-flash is already
      the documented default and the only provider actually in use. The `JevProvider` code stays
      (unit-tested, zero cost to keep), this just isn't worth spending real money/time validating
      against the live API right now. *(If revisited: a `smoke:jev` script, same pattern as Clef's.)*
- [x] **M4 — Run it as an actual GitHub Action (issues path).** Dogfooding on this repo
      (`Lochy2000/SIEVE`) itself rather than a separate throwaway repo — `sieve-triage.yml` +
      `sieve-report.yml` reference the action locally (`uses: ./`), with `actions/checkout` pinned
      to `main` so a PR can never get its own code executed. *(Test: real issue (#1) triggered
      Sieve Triage → artifact → Sieve Report end to end. First attempt hit the stale-`dist/`
      gotcha above; after rebuilding, a second real run succeeded — correctly classified as `bug`,
      flagged low reproducibility, attached the needs-repro comment, and (correctly) didn't
      escalate since confidence was high enough. Still dry-run only, and PRs haven't been tested
      yet — see below.)*
- [x] **M4b — Flip dry-run off and test the PR path.** *(Test: `dry-run: "false"` initially only
      landed on a branch, not `main` — `workflow_run` always uses the Report workflow as committed
      on the default branch, so it correctly stayed in dry-run until the branch was merged. Good
      confirmation the security model works as intended, not a bug. After merging, PR #3 (same-repo
      branch, not a fork yet) got a real `needs-tests` label applied for real, visible in the GitHub
      UI. `escalated: false` here is because no `llm-api-key` is configured yet — `risk_level`
      confidence was actually only 0.497, well below the 0.72 escalate threshold, so this would
      have escalated once Stage 2 is wired up (M5). Not a false negative, just an unconfigured
      stage.)*
- [ ] **M5 — Verify Stage 2 escalation for real.** Decided against a separate OpenAI/OpenRouter
      key: `llm-base-url`/`llm-api-key`/`llm-model` just need any OpenAI-compatible endpoint, so
      Stage 2 now reuses the same Cloudflare account/token as Stage 1 and the comment bot, pointed
      at Workers AI's OpenAI-compatible endpoint with `@cf/meta/llama-3.1-8b-instruct` — stays
      within the free daily Neuron allowance instead of needing a new paid account.
      `sieve-triage.yml`'s `triage` job and `CONFIGURATION.md`'s Quickstart example both updated.
      Added `scripts/smoke-test-stage2.ts` (`npm run smoke:stage2`) — sends the exact system
      prompt `pr-triage.ts` uses on a real escalation against a fake PR that silently widens an
      admin check (`req.user?.role` truthy check instead of `=== 'admin'`) and deletes the tests
      that would've caught it, to see whether the model actually flags that or just restates the
      diff. **Not yet run** — that's the next step, then a real escalation needs to be forced on
      an actual PR to confirm the posted comment end-to-end. *(Test: `npm run smoke:stage2`
      first, then same dry-run-first approach as M4 on a real PR designed to trigger `risk_level:
      security` or low confidence.)*
- [ ] **M6 — Try it on a PR from a fork**, since that's the whole reason for the two-workflow
      split. A PR from your own branch in the same repo won't exercise the untrusted-fork path.
      *(Test: open a PR from a fork of the test repo, confirm labels/comments still land.)*
- [ ] **M7 — Polish for other people to actually use.** README, a real `CONTRIBUTING.md`,
      recorded webhook fixtures so tests don't need network access, maybe the duplicate-detection
      feature we noticed `jev-triage` has that we don't. Only worth doing once M3–M6 prove the
      core idea actually works end to end.
- [x] **M8 — CodeRabbit-style comment bot.** Right now a successful triage either applies a
      bare label with no explanation (PR #3) or stays completely silent unless Stage 2 escalates.
      Goal: every PR/issue gets a short, branded, human-readable comment explaining what Stage 1
      decided and why, for near-zero added cost (not a new expensive LLM call on every event).
      All sub-milestones below are code-complete, unit-tested, **and now confirmed live** on the
      real repo (PR #16, after merging to `main` — see "worth remembering" below for why it had to
      be merged first): the placeholder comment posted immediately, then got replaced in place with
      the bot's plain-English summary, the collapsible "Decision details" table, and the telemetry
      footer, exactly as designed. *(A code review after M8b/c caught two real bugs in the
      `placeholder` job, both fixed before this merge: (1) fork PRs get a read-only `GITHUB_TOKEN`
      no matter what permissions the job declares, so `runPlaceholderMode` now catches and warns
      instead of throwing, so a 403 there can't fail the whole workflow run and block
      `sieve-report.yml`'s `workflow_run` gate; (2) `postPlaceholderComment` now skips posting if a
      marked comment already exists, so a repeat event like `issues: edited` can't clobber an
      already-posted final decision back to "triaging...". `runPlaceholderMode` also now honors
      `dry-run`. 48 tests green, including new `tests/reporter.test.ts` coverage. A PR actually
      testing this (#14) hit the `uses: ./` + `ref: main` dogfooding gotcha below before merge —
      not a bug in this feature.)*
  - [x] **M8a — Smoke-test the comment bot model for real.** Confirmed: Workers AI's
        OpenAI-compatible endpoint is `https://api.cloudflare.com/.../ai/v1/chat/completions`,
        same Bearer token as Clef, model id `@cf/ibm-granite/granite-4.0-h-micro` — our existing
        `OpenAiCompatProvider` worked completely unmodified. *(Test: `npm run smoke:bot` against
        PR #3's real decision — 122in/64out tokens, 2452ms, ≈0.8 Neurons (well inside the 10k/day
        free allowance). Output was accurate but dry/stat-recital-y ("confidence score of
        0.4973, indicating...") — the system prompt needs tightening in M8b so it reads like a
        comment a person wrote, not a readout of the JSON.)*
  - [x] **M8b — Redesign `Decision` + the comment template.** Added `Decision.botSummary`
        (optional, validated as a string), `src/comment-bot.ts` (`summarizeDecision`, tightened
        system prompt fixing the dry/stat-recital tone from M8a, deterministic fallback summary if
        the bot call fails or returns empty), and `src/comment-template.ts` (`buildComment`:
        header → bot summary → Stage 2 `commentBody` if present → collapsible `<details>`
        "Decision details" block with classification/labels/confidence table → telemetry footer).
        `reporter.ts` now always posts a comment via `buildComment` instead of only when
        `commentBody` was set. Wired into `main.ts`: `runTriageMode` builds a comment-bot provider
        from the same `cloudflare-account-id`/`cloudflare-api-token` inputs (skipped if either is
        missing, e.g. when running with TypeSafe as System 1) and sets `decision.botSummary`
        before the artifact-write/direct-apply branch, gated on `config.comment_bot.enabled`.
        46 tests green, `dist/index.js` rebuilt and verified.
  - [x] **M8c — Add the "in progress" placeholder.** A small new job firing immediately on
        `issues`/`pull_request`, safe to give write permission directly since it never reads
        untrusted content — it only posts a fixed string ("🔍 Sieve is triaging this...") keyed by
        the trusted PR/issue number, tagged with the existing `<!-- sieve-triage -->` marker so
        the Report job's current edit-in-place logic becomes the "reveal" step for free. Not real
        character-by-character streaming (GitHub comments can't do that) - two states, same as
        CodeRabbit actually does under the hood. *(Implemented as a new `mode: placeholder` on the
        action — `postPlaceholderComment` in `reporter.ts` reuses the existing `upsertComment`
        marker logic — plus a new `placeholder` job in `sieve-triage.yml` with its own
        `issues: write`/`pull-requests: write` permissions, triggered on the same `issues`/
        `pull_request` events as the untrusted `triage` job, checking out `main` only, never PR
        content.)*
  - [x] **M8d — Update the docs.** `ARCHITECTURE.md`: pipeline diagram gained the comment-bot
        step, new "Comment Bot" subsection, security-model note on the `placeholder` job, directory
        structure gained `comment-bot.ts`/`comment-template.ts`/`decision.ts`. `CONFIGURATION.md`:
        `placeholder` job added to the Quickstart's first workflow file (not a third file - same
        triggers as `triage`), `mode` input description extended, new `comment_bot` config block,
        §4 renamed to cover the full comment structure (bot summary → Stage 2 text → collapsible
        details → telemetry footer), not just the footer.

---

## worth remembering

- **`dist/index.js` must be rebuilt (`npm run build`) every time `src/` changes, and the rebuilt
  file committed.** GitHub Actions executes `dist/index.js` directly (per `action.yml`'s
  `main: dist/index.js`) — it never sees `src/` and never rebuilds anything itself. We fixed the
  Clef response-parsing bug in `src/` after the `npm run smoke:clef` test, reran `tsc`/`vitest`
  locally (all green), and both of us briefly treated that as "done" — but the committed
  `dist/index.js` still had the old broken parser bundled in. The first real test issue on
  `Lochy2000/SIEVE` hit exactly that stale-bundle bug, failing with the same error the smoke test
  had already fixed once. Lesson: green tests only prove `src/` is correct, not that the shippable
  artifact matches it — always `npm run build` and check it in before trusting a real Action run.

- **A privileged workflow's behavior is governed by `main`, not the PR touching it.** We flipped
  `dry-run` to `"false"` on a feature branch and the very next real run still used `"true"` —
  correctly, because `workflow_run` always executes the triggering workflow as committed on the
  default branch, never the PR's copy. Worth remembering before assuming a workflow-file edit
  "didn't work": check whether it's actually merged to `main` first.

- **GitHub Actions deprecated Node 20 runners** (forcing everything onto Node 24 regardless of
  what `action.yml` declares) partway through this project. Bumped `action.yml`'s
  `runs.using` from `node20` to `node24` once the deprecation warning showed up in a real run.

- **`uses: ./` + `checkout ref: main` means a PR can never test its own new action code, not just
  its own workflow YAML.** We deliberately pin every job's checkout to `main` so a PR can't get its
  modified `dist/index.js` to run with any token — but that means *any* job, including ones with no
  write access at all (like `placeholder`), always runs whatever's bundled on `main`, never this
  branch's. PR #14 added `mode: placeholder` and the `placeholder` job failed on its own PR with
  `Input required and not supplied: cloudflare-account-id` — not a bug: `main`'s old action didn't
  recognize `mode: placeholder`, fell through to `runTriageMode`, and that requires Cloudflare
  credentials the placeholder job never sets. Confirmed by checking `origin/main`'s bundled
  `dist/index.js` had zero references to `"placeholder"`. After merging to `main`, a fresh PR (#16)
  exercised the real flow successfully — placeholder posted, then replaced in place with the bot
  summary + decision details + telemetry footer. Lesson: dogfooding a new Sieve feature on this
  repo's own PRs can only prove the *workflow YAML* is wrong before merge; proving new *action*
  code works requires merging to `main` first, then testing on a fresh issue/PR.

---

## Honest open questions

- Is the Stage 1 → Stage 2 cascade actually *better* than just always calling a cheap LLM
  directly (e.g. `gpt-4o-mini` on everything)? We haven't measured cost or quality against that
  baseline — worth doing once M4/M5 are done and we have real numbers.
- `jev-triage` and `cachix/jev-action` (see `ARCHITECTURE.md` competitive landscape notes) cover
  some of the same ground already. Sieve's main differentiator is the LLM escalation stage and
  the zero-hosting Action-only distribution — that's only a real advantage if M4–M6 prove it
  works smoothly in practice.
- We still haven't load-tested what happens on a genuinely huge PR (thousands of files) against
  the preflight diff-size guard — the logic exists but hasn't seen a real large diff yet.
