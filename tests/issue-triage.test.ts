import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SieveConfig } from "../src/config";
import { triageIssue } from "../src/pipelines/issue-triage";
import type { SystemOneAnswer, SystemOneProvider, SystemOneResult, SystemTwoProvider } from "../src/providers/types";

function fakeSystem1(answers: Record<string, SystemOneAnswer>): SystemOneProvider {
  return {
    name: "fake-system1",
    maxContextTokens: 10_000,
    evaluate: async (): Promise<SystemOneResult> => ({ answers, usage: { inputTokens: 0, outputTokens: 0 } }),
  };
}

function fakeSystem2(content = "deep analysis"): SystemTwoProvider {
  return {
    name: "fake-system2",
    complete: async () => ({ content, usage: { inputTokens: 0, outputTokens: 0 } }),
  };
}

const baseCtx = { number: 42, title: "App crashes on launch", body: "it just crashes" };

describe("triageIssue", () => {
  it("returns an empty decision when issue triage is disabled in config", async () => {
    const config: SieveConfig = { ...DEFAULT_CONFIG, issues: { ...DEFAULT_CONFIG.issues, enabled: false } };
    const decision = await triageIssue(baseCtx, config, fakeSystem1({}));
    expect(decision.labels).toEqual([]);
    expect(decision.escalated).toBe(false);
  });

  it("labels a confident classification and sets it as the headline classification", async () => {
    const decision = await triageIssue(
      baseCtx,
      DEFAULT_CONFIG,
      fakeSystem1({
        issue_type: { type: "choice", choice: "bug", confidence: 0.95, probabilities: { bug: 0.95 } },
        reproducibility: { type: "score", score: 4, confidence: 0.9, probabilities: { "0": 0, "1": 0, "2": 0, "3": 0.9, "4": 0.1 } },
        urgency: { type: "score", score: 1, confidence: 0.9, probabilities: { "0": 0.9, "1": 0.1, "2": 0, "3": 0, "4": 0 } },
      })
    );
    expect(decision.labels).toContain("bug");
    expect(decision.classification).toBe("bug");
  });

  it("flags low reproducibility below the configured threshold and attaches the needs-info comment", async () => {
    const decision = await triageIssue(
      baseCtx,
      DEFAULT_CONFIG,
      fakeSystem1({
        issue_type: { type: "choice", choice: "bug", confidence: 0.95, probabilities: { bug: 0.95 } },
        reproducibility: { type: "score", score: 1, confidence: 0.9, probabilities: { "0": 0.9, "1": 0.1, "2": 0, "3": 0, "4": 0 } },
        urgency: { type: "score", score: 1, confidence: 0.9, probabilities: { "0": 0.9, "1": 0.1, "2": 0, "3": 0, "4": 0 } },
      })
    );
    expect(decision.labels).toContain(DEFAULT_CONFIG.issues.needs_info_label);
    expect(decision.commentBody).toBe(DEFAULT_CONFIG.issues.needs_info_comment);
  });

  it("escalates a verified, urgent bug to System Two when a provider is supplied", async () => {
    const system1 = fakeSystem1({
      issue_type: { type: "choice", choice: "bug", confidence: 0.95, probabilities: { bug: 0.95 } },
      reproducibility: { type: "score", score: 3, confidence: 0.9, probabilities: { "0": 0, "1": 0, "2": 0.9, "3": 0.1, "4": 0 } },
      urgency: { type: "score", score: 4, confidence: 0.9, probabilities: { "0": 0, "1": 0, "2": 0, "3": 0.9, "4": 0.1 } },
    });
    const decision = await triageIssue(baseCtx, DEFAULT_CONFIG, system1, fakeSystem2("root cause hypothesis"));
    expect(decision.escalated).toBe(true);
    expect(decision.commentBody).toContain("root cause hypothesis");
  });

  it("does not escalate an urgent verified bug when no System Two provider is configured", async () => {
    const system1 = fakeSystem1({
      issue_type: { type: "choice", choice: "bug", confidence: 0.95, probabilities: { bug: 0.95 } },
      reproducibility: { type: "score", score: 3, confidence: 0.9, probabilities: { "0": 0, "1": 0, "2": 0.9, "3": 0.1, "4": 0 } },
      urgency: { type: "score", score: 4, confidence: 0.9, probabilities: { "0": 0, "1": 0, "2": 0, "3": 0.9, "4": 0.1 } },
    });
    const decision = await triageIssue(baseCtx, DEFAULT_CONFIG, system1);
    expect(decision.escalated).toBe(false);
  });

  it("escalates on low confidence even when urgency/reproducibility don't independently warrant it", async () => {
    const system1 = fakeSystem1({
      issue_type: { type: "choice", choice: "question", confidence: 0.5, probabilities: { question: 0.5 } },
      reproducibility: { type: "score", score: 1, confidence: 0.9, probabilities: { "0": 0.9, "1": 0.1, "2": 0, "3": 0, "4": 0 } },
      urgency: { type: "score", score: 1, confidence: 0.9, probabilities: { "0": 0.9, "1": 0.1, "2": 0, "3": 0, "4": 0 } },
    });
    const decision = await triageIssue(baseCtx, DEFAULT_CONFIG, system1, fakeSystem2());
    expect(decision.escalated).toBe(true);
  });

  it("maps a matched subsystem choice to its configured label", async () => {
    const config: SieveConfig = {
      ...DEFAULT_CONFIG,
      subsystems: [{ name: "auth", label: "area: auth", description: "Authentication" }],
    };
    const decision = await triageIssue(
      baseCtx,
      config,
      fakeSystem1({
        issue_type: { type: "choice", choice: "bug", confidence: 0.95, probabilities: { bug: 0.95 } },
        reproducibility: { type: "score", score: 4, confidence: 0.9, probabilities: { "0": 0, "1": 0, "2": 0, "3": 0.9, "4": 0.1 } },
        urgency: { type: "score", score: 1, confidence: 0.9, probabilities: { "0": 0.9, "1": 0.1, "2": 0, "3": 0, "4": 0 } },
        subsystem: { type: "choice", choice: "auth", confidence: 0.88, probabilities: { auth: 0.88 } },
      })
    );
    expect(decision.labels).toContain("area: auth");
  });
});
