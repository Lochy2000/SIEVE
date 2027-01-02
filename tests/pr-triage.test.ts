import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, type SieveConfig } from "../src/config";
import { triagePullRequest, type PullRequestContext } from "../src/pipelines/pr-triage";
import type { SystemOneAnswer, SystemOneProvider, SystemOneResult, SystemTwoProvider } from "../src/providers/types";

function fakeSystem1(answers: Record<string, SystemOneAnswer>): SystemOneProvider {
  return {
    name: "fake-system1",
    maxContextTokens: 10_000,
    evaluate: async (): Promise<SystemOneResult> => ({ answers, usage: { inputTokens: 0, outputTokens: 0 } }),
  };
}

function fakeSystem2(content = "deep review"): SystemTwoProvider {
  return {
    name: "fake-system2",
    complete: async () => ({ content, usage: { inputTokens: 0, outputTokens: 0 } }),
  };
}

function baseCtx(overrides: Partial<PullRequestContext> = {}): PullRequestContext {
  return {
    number: 7,
    title: "Refactor auth middleware",
    body: "cleans up the session handling",
    authorLogin: "some-contributor",
    changedFilePaths: ["src/auth/session.ts"],
    diffLineCount: 40,
    truncatedDiff: "+ some diff content",
    ...overrides,
  };
}

const trivialAnswers: Record<string, SystemOneAnswer> = {
  risk_level: { type: "choice", choice: "trivial", confidence: 0.95, probabilities: { trivial: 0.95 } },
  is_low_effort: { type: "noul", noul: 0.9 },
  missing_tests: { type: "noul", noul: 0.9 },
};

describe("triagePullRequest", () => {
  it("returns an empty decision when PR triage is disabled in config", async () => {
    const config: SieveConfig = { ...DEFAULT_CONFIG, pull_requests: { ...DEFAULT_CONFIG.pull_requests, enabled: false } };
    const decision = await triagePullRequest(baseCtx(), config, fakeSystem1({}));
    expect(decision.labels).toEqual([]);
  });

  it("flags a low-effort PR from an untrusted author above the confidence threshold", async () => {
    const decision = await triagePullRequest(baseCtx(), DEFAULT_CONFIG, fakeSystem1(trivialAnswers));
    expect(decision.labels).toContain(DEFAULT_CONFIG.pull_requests.low_effort_label);
    expect(decision.labels).toContain(DEFAULT_CONFIG.pull_requests.missing_tests_label);
  });

  it("does not flag low-effort for a trusted author even if the model scores it as low-effort", async () => {
    const config: SieveConfig = { ...DEFAULT_CONFIG, preflight: { ...DEFAULT_CONFIG.preflight, trusted_authors: ["dependabot[bot]"] } };
    const decision = await triagePullRequest(
      baseCtx({ authorLogin: "dependabot[bot]" }),
      config,
      fakeSystem1(trivialAnswers)
    );
    expect(decision.labels).not.toContain(DEFAULT_CONFIG.pull_requests.low_effort_label);
  });

  it("applies the sensitive-path label from Stage 0 regardless of the Stage 1 result", async () => {
    const config: SieveConfig = { ...DEFAULT_CONFIG, preflight: { ...DEFAULT_CONFIG.preflight, sensitive_paths: ["src/auth/**"] } };
    const decision = await triagePullRequest(baseCtx({ changedFilePaths: ["src/auth/session.ts"] }), config, fakeSystem1(trivialAnswers));
    expect(decision.labels).toContain(config.preflight.sensitive_label);
  });

  it.each([
    { lowEffort: 0.03, missingTests: 0.04, escalates: false, labels: [] },
    { lowEffort: 0.49, missingTests: 0.04, escalates: true, labels: [] },
    { lowEffort: 0.03, missingTests: 0.51, escalates: true, labels: [] },
    { lowEffort: 0.94, missingTests: 0.96, escalates: false,
      labels: [DEFAULT_CONFIG.pull_requests.low_effort_label, DEFAULT_CONFIG.pull_requests.missing_tests_label] },
  ])("routes binary answers by certainty ($lowEffort, $missingTests)", async ({ lowEffort, missingTests, escalates, labels }) => {
    const answers: Record<string, SystemOneAnswer> = {
      ...trivialAnswers,
      is_low_effort: { type: "noul", noul: lowEffort },
      missing_tests: { type: "noul", noul: missingTests },
    };
    const system2 = fakeSystem2();
    const complete = vi.spyOn(system2, "complete");
    const decision = await triagePullRequest(
      baseCtx({ changedFilePaths: ["docs/guide.md"] }), DEFAULT_CONFIG, fakeSystem1(answers), system2
    );
    expect(decision.escalated).toBe(escalates);
    expect(complete).toHaveBeenCalledTimes(escalates ? 1 : 0);
    expect(decision.labels).toEqual(labels);
    expect(decision.confidence.is_low_effort).toBe(lowEffort);
    expect(decision.confidence.missing_tests).toBe(missingTests);
  });

  it("still escalates a sensitive path when binary answers confidently say no", async () => {
    const config: SieveConfig = { ...DEFAULT_CONFIG, preflight: { ...DEFAULT_CONFIG.preflight, sensitive_paths: ["src/auth/**"] } };
    const answers: Record<string, SystemOneAnswer> = {
      ...trivialAnswers,
      is_low_effort: { type: "noul", noul: 0.03 },
      missing_tests: { type: "noul", noul: 0.04 },
    };
    const system2 = fakeSystem2();
    const complete = vi.spyOn(system2, "complete");
    const decision = await triagePullRequest(baseCtx(), config, fakeSystem1(answers), system2);
    expect(decision.escalated).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(decision.labels).toContain(config.preflight.sensitive_label);
  });

  it("escalates to System Two for a confident architectural/security risk level", async () => {
    const answers: Record<string, SystemOneAnswer> = {
      risk_level: { type: "choice", choice: "security", confidence: 0.9, probabilities: { security: 0.9 } },
      is_low_effort: { type: "noul", noul: 0.05 },
      missing_tests: { type: "noul", noul: 0.05 },
    };
    const decision = await triagePullRequest(baseCtx(), DEFAULT_CONFIG, fakeSystem1(answers), fakeSystem2("found a risk"));
    expect(decision.escalated).toBe(true);
    expect(decision.commentBody).toContain("found a risk");
  });

  it("does not escalate on risk level alone when confidence is below min_confidence", async () => {
    const answers: Record<string, SystemOneAnswer> = {
      risk_level: { type: "choice", choice: "security", confidence: 0.5, probabilities: { security: 0.5 } },
      is_low_effort: { type: "noul", noul: 0.05 },
      missing_tests: { type: "noul", noul: 0.05 },
    };
    // 0.5 is also below escalate_below_confidence (0.72), so this exercises the "low confidence"
    // escalation path separately from the "confident high risk" path below.
    const decision = await triagePullRequest(baseCtx(), DEFAULT_CONFIG, fakeSystem1(answers), fakeSystem2());
    expect(decision.escalated).toBe(true);
  });

  it("never escalates an oversized diff even if risk level would otherwise warrant it", async () => {
    const config: SieveConfig = { ...DEFAULT_CONFIG, preflight: { ...DEFAULT_CONFIG.preflight, max_diff_lines: 10 } };
    const answers: Record<string, SystemOneAnswer> = {
      risk_level: { type: "choice", choice: "security", confidence: 0.95, probabilities: { security: 0.95 } },
      is_low_effort: { type: "noul", noul: 0.05 },
      missing_tests: { type: "noul", noul: 0.05 },
    };
    const decision = await triagePullRequest(baseCtx({ diffLineCount: 1000 }), config, fakeSystem1(answers), fakeSystem2());
    expect(decision.escalated).toBe(false);
    expect(decision.labels).toContain(config.preflight.oversized_label);
  });

  it("maps a matched subsystem choice to its configured label", async () => {
    const config: SieveConfig = { ...DEFAULT_CONFIG, subsystems: [{ name: "auth", label: "area: auth", description: "Auth" }] };
    const answers: Record<string, SystemOneAnswer> = {
      ...trivialAnswers,
      subsystem: { type: "choice", choice: "auth", confidence: 0.9, probabilities: { auth: 0.9 } },
    };
    const decision = await triagePullRequest(baseCtx(), config, fakeSystem1(answers));
    expect(decision.labels).toContain("area: auth");
  });
});

describe("R1 explicit review status", () => {
  const risk: Record<string, SystemOneAnswer> = { ...trivialAnswers, risk_level: { type:"choice",choice:"security",confidence:0.95,probabilities:{security:0.95} } };
  it("reports warranted but unavailable analysis as triage only", async () => {
    const decision = await triagePullRequest(baseCtx(), DEFAULT_CONFIG, fakeSystem1(risk));
    expect(decision).toMatchObject({ reviewStatus:"triage_only",reviewReason:"not_configured",escalated:false });
  });
  it("reports a failed provider without pretending review passed", async () => {
    const system2 = fakeSystem2(); vi.spyOn(system2,"complete").mockRejectedValue(new Error("untrusted provider detail"));
    const decision = await triagePullRequest(baseCtx(), DEFAULT_CONFIG, fakeSystem1(risk),system2);
    expect(decision).toMatchObject({reviewStatus:"analysis_failed",reviewReason:"provider_error",escalated:true});
    expect(decision.commentBody).toBeUndefined();
  });
  it("reports an empty result as incomplete", async () => {
    expect(await triagePullRequest(baseCtx(),DEFAULT_CONFIG,fakeSystem1(risk),fakeSystem2(" "))).toMatchObject({reviewStatus:"analysis_failed",reviewReason:"empty_response"});
  });
  it("reports successful narrow diff analysis", async () => {
    expect(await triagePullRequest(baseCtx(),DEFAULT_CONFIG,fakeSystem1(risk),fakeSystem2("risk"))).toMatchObject({reviewStatus:"diff_analysis",escalated:true});
  });
});
