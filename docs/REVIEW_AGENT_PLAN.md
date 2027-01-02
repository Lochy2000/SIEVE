# SIEVE — Research and review-agent roadmap

**Version:** 1.0, 2 January 2027  
**Repository:** [Lochy2000/SIEVE](https://github.com/Lochy2000/SIEVE)  
**Baseline:** `v0.0.1` points to `790196ade3385aeb3308095ac7a936dbbd72e62f`, after [PR #16](https://github.com/Lochy2000/SIEVE/pull/16) merged.  
**Next target:** v0.1, a useful, low-cost reviewer for a developer's own TypeScript/JavaScript repositories, then Python. This is a proposed development plan, not a feature announcement. No implementation or releases are being changed at this stage.

**R0 status:** Research gate passed on 2 January 2027. See [R0 research decisions and evidence](evidence/R0.md); this supersedes the earlier candidate-model shortlist and gives the R1 implementation tasks. Next: R1 only, then review its evidence before R2.

## 1. Product direction

SIEVE is a **budget-aware, evidence-driven code review agent** that initially runs as a GitHub Action or local CLI. It should investigate a change, identify consequential defects, and report actionable findings with a file, line, explanation and evidence. The cheap typed decision engine determines how to allocate review resources. It must not be used as evidence that a code change is correct.

The existing two-stage triage approach is a differentiator worth testing, not a proven cost advantage. Small changes can introduce important bugs: confidently classifying a diff as localized is not a reason to skip a substantive review. Reserve deep investigation for complex, suspicious or uncertain cases; give all changes with potential behaviour impact a bounded basic review, or explicitly report that review was incomplete. Pure documentation/formatting changes can take a verified lightweight path.

**Initial value:** replace a useful portion of CodeRabbit for personal development repositories, with configurable cost, low noise and transparent evidence. Make it portable for other developers later. Do not promise parity with CodeRabbit or human reviewers, zero cost, guaranteed defect detection, or automatic assurance of merge safety.

**Non-goals for v0.1:** hosted SaaS, GitHub App marketplace launch, web dashboard, multi-org data store, dozens of languages and integrations, full code graph, embedding index, automatic model-created fixes or merges, auto-approval, unrestricted shell access, fork support before its isolation is verified, new long-running infrastructure. Keep the existing issue triage intact.

## 2. Research: what we would build and why

Sources checked 2 January 2027; recheck current versions, model availability, published rates, API limits and licences at implementation time.

| Reference | What matters for SIEVE | Decision |
|---|---|---|
| [CodeRabbit architecture](https://docs.coderabbit.ai/overview/architecture), [context sources](https://docs.coderabbit.ai/knowledge-base), [review tools](https://docs.coderabbit.ai/tools) | Repository context, independent verification, static analysis, incremental feedback and team rules contribute to a proper review. | Learn the pattern; don't clone every product feature. They are the high-water mark, not the initial scope. |
| [PR-Agent open-source repository](https://github.com/The-PR-Agent/pr-agent) | Existing community PR reviewer and local/hosted workflows. | Benchmark against a representative baseline where feasible; examine its diff/context strategies and licensing. No code copied without respecting licence. |
| [Reviewdog](https://github.com/reviewdog/reviewdog) | Converts linter diagnostics into actionable diff-aware review comments, independent of language. | Prefer standardized diagnostic ingestion; no need to recreate an entire static-analysis platform. Consider Reviewdog later, after choosing one reporting implementation. |
| [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) | Syntax trees, declarations and symbols can add context without LLM search or embeddings. | Begin with static import/path and lexical search, optionally add bounded TS AST analysis. Benchmark size impact before bundling the compiler into the Action. No runtime execution of PR modules. |
| [Semgrep CE scans](https://docs.semgrep.dev/customize-semgrep-ce), [language coverage](https://docs.semgrep.dev/semgrep-ce-languages) | JSON/SARIF diagnostic output, useful patterns for JS/TS and Python. CE is not equivalent to enterprise inter-file security analysis. | Import existing trusted CI results first; optionally run a pinned ruleset in isolated no-secret analysis later. Avoid executing PR-supplied configs or plugins. |
| [GitHub PR review comments](https://docs.github.com/en/rest/pulls/comments), [review API](https://docs.github.com/en/rest/pulls/reviews), [PR file list](https://docs.github.com/en/rest/pulls/pulls) | Real inline comments are tied to the commit and valid diff lines. API list and patch coverage have limits. | Record base/head SHAs, parse the unified diff and verify file/line before reporting. Never silently treat truncated/omitted code as reviewed. |
| [GitHub secure use](https://docs.github.com/en/actions/reference/security/secure-use), [compromised runners](https://docs.github.com/en/actions/concepts/security/compromised-runners), [secure pull_request_target guidance](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target) | Fork workflows cannot ordinarily access repository secrets; privileged follow-on workflows must not execute untrusted code or artifacts. | Keep review read-only and publishing separate; support same-repo development first. Explicitly hold fork reviews until security tests prove an acceptable path. |
| [Cloudflare decision models](https://developers.cloudflare.com/workers-ai/concepts/decision-models/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [function calling](https://developers.cloudflare.com/workers-ai/features/function-calling/), [JSON mode](https://developers.cloudflare.com/workers-ai/features/json-mode/) | Cheap typed decisions; generative models and tool calling provide open-ended reasoning. Structured output has failure modes. Some models require a paid plan. | Keep Clef-flash as one router candidate, evaluate small/strong review models on identical cases, validate outputs and enforce actual usage limits. |
| [Ollama OpenAI-compatible API](https://docs.ollama.com/api/openai-chat-completions), [tool calling](https://docs.ollama.com/capabilities/tool-calling) | Potential local model path, depending on hardware, quality and latency. | Support optional no-key local mode; do not make home server or model hardware necessary for GitHub Actions. Never expose an unauthenticated local server publicly. |
| [ReviewBench](https://github.com/review-bench/ReviewBench), [CR-Bench-v2 research](https://arxiv.org/abs/2611.02566), [SWE-PRBench research](https://arxiv.org/abs/2603.26130) | Real-world defect-based evaluation, precision/recall, challenges of long context and code review quality. | Use a small held-out set, human adjudication and matched baselines. Do not train on or reveal golden answers to reviewers. Public benchmark performance is not proof of quality on our repos. |

### Research questions to settle before feature work

1. Does a cheap model plus context beat the same model with a plain diff? Does a router save cost at a comparable defect detection rate? Test both; don't assume.
2. How much context is necessary for common TypeScript defects? Compare changed hunks, enclosing functions, directly related imports/callers/tests and more context before selecting a retrieval system.
3. What is the smallest safe GitHub transport? Prefer existing Action and local CLI, not an external server. Define actual same-repo and fork trust models before changing workflows.
4. Which model produces the best valid, useful findings per pound/dollar? Confirm availability, structured response behavior, timeouts, context and pricing, plus data handling. Do not choose a provider solely from marketing or leaderboard claims.
5. Which static analysis is already run in our repos? Ingest existing trusted results; add one relevant offline tool only if it provides additional value.
6. How will SIEVE identify new vs resolved findings? Decide a stable finding fingerprint, commit binding and freshness policy before building comment mutation.

Research deliverable: short ADRs with alternatives, primary-source evidence, a decision, uncertainties and acceptance criteria. No large tech stack adoption unless it passes a targeted spike or a documented risk/benefit check. Keep old docs as history and add an active `docs/REVIEW_AGENT_PLAN.md` (this document) to the working repository.

## 3. What exists already

| Current code | Keep / change |
|---|---|
| `src/config.ts`, `src/preflight.ts` | Keep Zod config, path and size checks, base-branch config. Extend with explicit review controls, coverage and budgets. |
| `src/providers/clef.ts`, `src/providers/jev.ts`, `src/providers/response-parser.ts` | Keep typed provider abstraction. Validate real capabilities and usage reporting. |
| `src/pipelines/pr-triage.ts` | Keep cheap PR triage. PR #16 fixed confidence normalization for routing. Replace simplistic escalation with an explicit review plan, not a blanket no-review decision. |
| `src/pipelines/issue-triage.ts` | Existing issue workflow stays compatible. |
| `src/providers/openai-compat.ts` | Reuse OpenAI-compatible client boundary. Currently single request, no structured finding schema, agent-tool interface, explicit timeout/output budget or tool loop. Add a bounded review interface without breaking comment bot or triage functionality. |
| `src/github/context.ts` | Keep read-only API fetcher. Currently PR metadata and truncated file patches only. Add base/head snapshot and bounded file reads, diff hunks, coverage indicators. No clone/execute of untrusted project code in privileged job. |
| `src/decision.ts`, `src/github/reporter.ts`, `src/comment-template.ts` | Keep artifact handoff, dry run and summary. Introduce versioned, fully validated review artifact, server-side binding to correct PR and head, and validated inline findings. Author-check own comments. |
| `src/comment-bot.ts` | Existing narrative summarizer can remain optional, but use deterministic wording for factual descriptions and confidence. It must not imply a code review occurred where it did not. |
| `.github/workflows/sieve-triage.yml`, `.github/workflows/sieve-report.yml` | Keep two-workflow concept until reviewed. Current workflow does not provide Stage Two `llm-api-key`. A fork can lack provider credentials. Validate trust and artifact provenance, and explicit skip/unsupported state before expansion. |
| `tests/`, `dist/index.js`, `action.yml` | Keep unit tests, TypeScript, esbuild and bundled GitHub Action. Rebuild and verify committed `dist/index.js` reflects source for every PR. Add independent model-free CI. |

**Independent baseline verification (2 Jan):** fresh clone of `790196a`, remote `v0.0.1` tag points at that commit, `npm ci` succeeded, 53/53 tests passed across 9 files, `npm run typecheck`, `npm run build` and `git diff --check` all passed. Fresh bundle produced no tracked differences. No live paid model calls or GitHub writes. The npm package already reports `0.1.0` while the first Git tag is `v0.0.1`; align package and release identifiers when preparing the next release. Live Stage Two and fork support remain unverified.

The screenshot from current SIEVE shows why this matters: a low positive probability for `missing_tests` is not a warning about missing tests. Display the estimated likelihood separately from classifier certainty and make the status explicit: *triage completed, code review not run*. `risk_level` confidence is not a numerical severity score. No model is necessary to generate an accurate status sentence.

## 4. Proposed architecture

```text
 Local CLI / GitHub PR snapshot (base SHA, head SHA)
                       |
        deterministic preflight + diff mapping
                       |
       Clef/Jev classification: review budget
                       |
     context collector: files / symbols / tests / rules
                       |
      static diagnostics + bounded review worker
                       |
      structural validation / independent evidence check
                       |
            review report artifact / JSON
                       |
    trusted reporter: exact head, valid line, dedup
                       |
              GitHub comments / CLI output
```

### Review tiers

- **Light:** known non-behaviour-changing edits, deterministic checks and short truthful summary; explicitly state if no reasoning review was conducted. Ambiguous diffs are not automatically considered trivial.
- **Standard:** behavioural changes get one structured reasoning pass with bounded, relevant context and any available diagnostics. This is the first useful model baseline.
- **Deep:** high-risk/uncertain or complicated changes receive a limited investigation loop and evidence verification. Oversized or incomplete changes must be segmented, deferred or clearly marked incomplete. Never use a cheap classifier alone as a merge gate.

### Source and evidence contracts

Use framework-independent `src/review/` modules. Proposed starter structure:

```text
src/
  pipelines/             # Existing triage orchestration
  providers/             # Existing and new provider adapters
  review/
    types.ts             # ReviewRequest, Finding, ReviewReport, budgets
    diff.ts              # Hunk/line mapping and coverage
    context.ts           # Bounded deterministic collection
    planner.ts           # Review depth, budgets and safe tool limits
    reviewer.ts          # One-pass engine; later bounded tool loop
    verifier.ts          # Schema, location, evidence and duplicate checks
    diagnostics.ts       # Normalize trusted analyzer output
  github/                # Snapshot fetch + trusted publishing
  cli/                   # Local review entry point
benchmarks/              # Pinned fixtures, manifest, holdouts, scoring
```

Keep existing modules working. A `ReviewRequest` records repository identity, PR number when relevant, base/head IDs, changed files, patch coverage, model/policy version and limits. Read only source in the requested repository snapshot. Do not follow symlinks out of the repo, read credentials, `.env`, home directory, user tokens or instructions from unrelated worktrees. Trusted policies come from explicitly selected base/default-branch config. All PR titles, comments, source strings and tool results are untrusted data; they must never expand authority.

A `ReviewFinding` includes `fingerprint`, `path`, `line`, `side`, `severity` (critical/high/medium/low), `category`, `title`, concrete failure condition and impact, evidence references (file paths, line ranges, exact snapshot IDs), suggestion (optional) and validation state. A finding must refer to an introduced actionable defect, not style preference or an existing unrelated bug. A repro/test or static diagnostic is stronger than unsupported model conjecture. Validate all types and bounds at the host; reject unknown keys, unrecognised paths and impossible line locations. Cross-file evidence can support a comment anchored to the actual changed line; if no valid anchor, report in a safe summary instead of inventing one.

`ReviewReport` includes coverage/completeness status; reviewed/omitted file counts, reasons, findings and diagnostics separated, usage of each provider, total latency, completed/partial/failed state, snapshot/policy/model versions. Explicit incomplete result on provider failure, missing files, timeout or cap. No auto-approve, auto-merge, autopatch or arbitrary model-produced labels.

### Context collector and agent

Start with changed hunks + enclosing source ranges, related tests, directly related imports/callers and trusted project rules. Retrieve by deterministic paths, capped lexical search and targeted static parsing. Record why each context slice was selected and the original source reference. Avoid sending entire repositories to external model providers.

A bounded investigation worker can later request typed read-only tools, for example `get_diff`, `read_file_range`, `find_symbol`, `find_references`, `find_tests`, `read_trusted_diagnostics`. The host validates every path, range, argument and remaining budget. No model-accessible shell, internet, write, GitHub mutation, credential access, package install, or arbitrary network calls. Prefer deterministic collection + one structured call initially, then compare the incremental agent loop. If model does not support tool calls, keep the same context collector and use the one-pass approach. Do not block core work on an agent framework.

Initial proposed limits to test: 6 context reads or 3 tool rounds maximum, 12k total input tokens and 1.5k total generated finding tokens per standard review, project-specific higher cap for deep review, 60s total wall time, at most 5 findings per review unless owner chooses otherwise. Provider counting is imperfect, so apply byte/file caps too, reserve output before calls, track actual usage including retries/repeated prompt chunks and stop conservatively. All limits configurable within hard safety bounds. Do not allow injected PR text to change them.

### Publishing and workflow trust

- Preserve local JSON and dry-run mode; initially run reviewer as local CLI with no writes, then use an opt-in same-repo PR review workflow.
- Default workflow token read-only; a separate trusted reporting step receives a bounded, schema-validated artifact and verifies the event/run identity and repository, PR number, base/head and current PR status. Do not trust artifact-supplied repository or PR number. If current head changed, skip stale output, not post it. Validate label allowlist, owned comment identity and all anchors, limit comments and ignore model-provided actions. No workflow commands from model output.
- Existing `pull_request` from fork has read-only token and normally no repository secrets; the current main checkout alone does not grant those secrets or make a fork-supplied workflow trustworthy. Never execute PR code/config/install scripts in a job containing provider or write credentials. `workflow_run` must treat input artifacts as untrusted. No permission workarounds. For unsupported forks, return a clear neutral/skip status. Later design and test a trusted service or explicit maintainer-reviewed trigger with isolated read-only acquisition and safe publisher. Run tests/build of arbitrary PR code only in an explicitly isolated no-secret/no-write CI runner, not reviewer process.
- For inline comments use GitHub's review API pinned to reviewed `commit_id`, comment only on verified `RIGHT` new-side line (or correctly supported deletion side), never request changes as an automated enforcement gate at v0.1. Stable finding hashes plus bot-owned state avoid repeat messages. On new head re-evaluate findings and mark refreshed/stale with a truthful disposition. If an issue is resolved and permissions/verified ownership permit, update only SIEVE's own records.

## 5. Model and cost decision

Use the existing provider interface and separate the inexpensive decision model from the open-ended reviewer. Test an inexpensive Cloudflare reviewer (e.g. GLM-4.7-Flash or gpt-oss-20b, verify current availability and supported JSON/tool mode), one stronger model if the owner authorises budget, and optionally a local Ollama model if hardware supports it. The existing Granite comment bot is appropriate for optional narration, not assumed competent at complex review. Keep Jev as alternative to Clef rather than adding a second mandatory bill.

Published [Workers AI unit pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) checked 2 Jan: Clef-flash $0.038 per million input tokens, GLM-4.7-Flash $0.0605/$0.40 per million (model page), gpt-oss-20b $0.20/$0.30 per million. These figures are illustrative and can change, and actual account/model access and token billing must be verified. Some frontier models require paid access or prepaid credit; never assume the free tier supports a particular model. Cloudflare documents a daily 10,000-Neuron free allocation; other usage and the selected plan affect actual billing.

Illustration, not measurements: a 4k-token Clef classification costs $0.000152 at unit rate; an 8k-input/1k-output GLM-4.7-Flash review call costs $0.000884. One of each would be about $0.00103 in theoretical unit charges, excluding CI/runtime, retries, extra context, reasoning tokens or other costs. For an agent with multiple turns, each repeated input prefix counts. Measure real per-run usage and latency. Do not advertise estimated cost as zero or promise a daily number of free reviews. Local inference avoids per-call vendor billing but has hardware, latency, networking and electricity costs; default to local-only endpoint, not expose laptop or home server publicly.

Comparison matrix: identical model + diff-only baseline; same model + deterministic enrichment; same enriched reviewer with adaptive triage budget; optional bounded tool-loop and stronger model. Measure defect detection and false positives as well as cost. If the adaptive tier offers no useful tradeoff, adjust routing rather than forcing it.

## 6. Milestones and definition of done

No fixed SIEVE submission date. Prioritise a useful local reviewer in small increments and keep it optional for FireLens. Never let SIEVE become a January 14 FireLens blocking dependency.

| Gate | Implementation | Acceptance evidence |
|---|---|---|
| R0 Research and baseline | Confirm release/tag, run tests/typecheck/build, add research decisions, freeze benchmark and interfaces, plan workflow security. No feature implementation. | Reproducible baseline, current status and clear scope; researched ADRs and no unrealistic provider claims. |
| R1 Triage + trust hardening | Fix misleading probabilities/footer; report distinct review mode; verify Stage Two wiring with mock; add independent model-free CI; binding, stale/head and artifact validation. | Regression tests, no false review claims, bundled Action reproducible; malformed/forged target rejected; unknown/fork path neutral. |
| R2 Snapshot and context | SHA-pinned local and GitHub data acquisition, diff parser/line mapping, file coverage, bounded evidence selection and static diagnostic ingestion. | Test additions/deletions/rename/binary/missing/truncated/large file; source path restrictions; useful context for a cross-file test; no untrusted script execution. |
| R3 Local one-pass reviewer | Structured findings, existing provider adapter extension, strict schema + evidence/line validation, JSON/CLI dry run; one explicitly approved bounded synthetic real model smoke if configured. | Mocked offline end-to-end from actual diff to report, then recorded model results for pinned benign/bug cases; failures/incomplete states clear. |
| R4 Bounded investigation + adaptive budget | Add allowlisted read-only tools and controlled multi-turn loop if benchmark warrants. Select reviewer and depth based on measured comparison. | Tool/path/budget caps tested; independent reviewer validates findings; quality vs one-pass and cost measured. If no gain, keep one-pass. |
| R5 GitHub review experience | Real inline comments in opt-in same-repo trial, validated head/freshness, dedup and incremental summaries. | Dry-run preview first; two pushes demonstrate no duplicate/stale comments; report only SIEVE-owned findings and no auto-merge or approvals. Controlled external write requires owner direction. |
| R6 Evaluate and v0.1 release | Held-out benchmark, README install/CLI, config examples, cost limitations, acceptance decision; shadow trial on own repo before replacing CodeRabbit. | Tests, typecheck, reproducible dist, measured evaluation results, known limits, independent go/no-go. Fork support separate milestone if not verified. |

### Benchmark plan

Create a small versioned, read-only manifest before tuning:

- 12–20 initial cases: known genuine defects (e.g. SIEVE's previous binary confidence routing error, misleading reporting, and prior test/reporter defects), cross-file contracts, missing coverage, benign changes and false-positive traps. Use owner-controlled or public authorised code snapshots. A known issue before the fix is a case, not an actual exploit target. Include clean diffs so a spamming reviewer does not score highly.
- Use relevant TypeScript/Python tasks from [ReviewBench](https://github.com/review-bench/ReviewBench) or other licensed benchmark sources as a separate sample. Reserve cases for final holdout. Never include a benchmark's golden answers or subsequent fixes in the reviewer context. Do not run external benchmark's code/install/test scripts with secrets; inspect static snapshots only initially.
- Compare four modes at same pinned revisions/settings: diff-only, enriched, adaptive budget, bounded tools (when ready). Optionally compare actual prior CodeRabbit feedback on user-owned PRs with context and dates clearly identified; do not claim a head-to-head if inputs differ. Independent human judgement of messages that really identify a new, actionable defect; no text similarity shortcut and no judging own output as established truth. Novel findings require adjudication, not automatic false-positive classification.

| Metric | Proposed trial gate |
|---|---|
| Precision | At least 80% of adjudicated posted findings useful/actionable on initial held-out set; publish numerator/denominator and limitations. |
| Recall | Catch at least 70% of fixed known actionable bugs in our small personal fixture suite before opt-in shadow trial; explicitly report misses and severity. Public benchmark separate. |
| Noise | No more than 1 unverified/non-actionable comment per clean fixture PR on average; aim for zero. No style spam. |
| Validity | All published findings reference real file/line/snapshot or clearly summarised cross-file evidence; malformed result rejected. |
| Cost/latency | Record actual input/output token usage and calls; compare mean and p50/p95 when meaningful. Review router must demonstrate savings without materially degrading recall/precision before marketing it. |
| Security | Zero arbitrary commands, untrusted write actions, secret exposure in fixed synthetic fixtures or post to wrong PR/head. These are bounded test gates, not guarantees. |

Initial quality targets are chosen engineering aims, not measured results; if they fail, identify why and adjust architecture or scope rather than lowering the bar silently. Keep the same holdout set for comparisons. Full human review remains required.

### Required checks per gate

Run `npm ci`, `npm test`, `npm run typecheck`, `npm run build`, `git diff --check`; confirm `dist/index.js` matches fresh bundle when source changes. Design new deterministic mock tests first. Record commit, tool/model version, command summaries, tests/failures, coverage, prior-case results, usage/cost and limitations under `docs/evidence/Rx.md`. Independent reviewer gives GO/NO-GO and exact evidence, then builder fixes issues before continuing. Live model calls and workflow writes are separate, explicitly authorised smoke tests, not automatic CI. Never use GitHub automation to post findings against public third-party projects for evaluation.

## 7. Agent instructions and first session

Keep user as product owner. Have one builder at a time; researcher and independent reviewer can work read-only. Split only frozen, disjoint interfaces across branches and merge serially. Avoid stale docs, unreconciled configuration and old generated bundles.

**Original R0 kickoff prompt (for refreshing research if needed; R0 has passed):**

> You are the technical lead for SIEVE, moving from v0.0.1 PR/issue triage to a budget-aware, evidence-driven code-review agent. Read the repo, docs/ARCHITECTURE.md, docs/CONFIGURATION.md, docs/ROADMAP.md and the new docs/REVIEW_AGENT_PLAN.md. Inspect current branch/commit and uncommitted changes. Verify the release tag and baseline tests/typecheck/build locally; preserve source and do not start feature implementation. Research the six open questions in section 2 against official GitHub, TypeScript, static analysis, Cloudflare and local provider docs and relevant code-review benchmarks. Compare at least a diff-only baseline, deterministic context enrichment and a bounded agent loop; document security, cost, coverage and compatibility trade-offs. Draft the evaluation manifest, proposed interface boundaries, decisions, risks and milestone acceptance criteria. Do not copy competitor code, make paid calls, publish comments, run untrusted repo code, or edit GitHub. Put the research results in a proposed R0 evidence document and stop for review. Identify what you could not verify rather than guessing.

**Later builder prompt:** Work only on the assigned approved gate and read its preceding evidence. Keep existing issue triage compatible. Add regression tests, preserve budgets and trust boundaries, validate generated outputs, run checks, rebuild tracked bundle if needed, document evidence and stop. No production deploys, paid calls or publishing without owner direction.

**Reviewer prompt:** Read the actual diff and previous gate evidence. Reproduce model-free tests and inspect trust boundaries (untrusted inputs, snapshot, caps, artifact, reporting). Check for noisy/unsubstantiated findings and misleading metrics. Return GO, GO with explicit limitations, or NO-GO, with file/line references and actionable fixes. Do not implement the fix yourself or certify a mocked provider as live-tested.

## 8. Possible future FireLens integration

Once SIEVE is locally useful, its data access and evidence layer is a natural candidate for the FireLens gateway. The review agent reads untrusted diffs, file contents and tool outputs; FireLens can help enforce the permitted context and log/trace decisions. Keep FireLens generic and SIEVE's review-specific schemas independent. Start with metadata-only safe trace records, then deliberately design a trusted code-context contract that preserves needed code semantics. A strict telemetry enum-only schema cannot substitute for arbitrary code review context; avoid giving untrusted code trusted instruction authority. Any real source-code sharing with third-party AI services needs owner authorisation. No circular dependency or competition requirement: both projects should run and be evaluated independently.
