import { describe, expect, it } from "vitest";
import { buildComment } from "../src/comment-template";
import { DEFAULT_CONFIG, type SieveConfig } from "../src/config";
import type { Decision } from "../src/decision";

const baseDecision: Decision = {
  targetType: "pull_request",
  number: 3,
  labels: ["needs-tests"],
  classification: "trivial",
  botSummary: "Tests look missing here, otherwise low risk.",
  escalated: false,
  confidence: { risk_level: 0.4973, missing_tests: 0.8958 },
  telemetry: { provider: "cloudflare-clef", model: "clef-flash", latencyMs: 504 },
};

describe("buildComment", () => {
  it("includes the bot summary as the headline", () => {
    const comment = buildComment(baseDecision, DEFAULT_CONFIG);
    expect(comment).toContain("Tests look missing here, otherwise low risk.");
  });

  it("includes the needs-info / Stage 2 commentBody when present, alongside the bot summary", () => {
    const decision: Decision = { ...baseDecision, commentBody: "Deep review: looks fine." };
    const comment = buildComment(decision, DEFAULT_CONFIG);
    expect(comment).toContain("Tests look missing here, otherwise low risk.");
    expect(comment).toContain("Deep review: looks fine.");
  });

  it("wraps the structured details in a collapsible <details> block", () => {
    const comment = buildComment(baseDecision, DEFAULT_CONFIG);
    expect(comment).toContain("<details>");
    expect(comment).toContain("<summary>Decision details</summary>");
    expect(comment).toContain("**Classification:** trivial");
    expect(comment).toContain("**Labels applied:** needs-tests");
    expect(comment).toContain("| risk_level | 0.50 |");
    expect(comment).toContain("| missing_tests | 0.90 |");
  });

  it("shows '(none)' when no labels were applied", () => {
    const comment = buildComment({ ...baseDecision, labels: [] }, DEFAULT_CONFIG);
    expect(comment).toContain("**Labels applied:** (none)");
  });

  it("includes the telemetry footer only when configured on", () => {
    const withFooter = buildComment(baseDecision, DEFAULT_CONFIG);
    expect(withFooter).toContain("Triaged by **Sieve**");

    const withoutFooterConfig: SieveConfig = {
      ...DEFAULT_CONFIG,
      escalation: { ...DEFAULT_CONFIG.escalation, include_telemetry_footer: false },
    };
    const withoutFooter = buildComment(baseDecision, withoutFooterConfig);
    expect(withoutFooter).not.toContain("Triaged by **Sieve**");
  });

  it("still produces a sensible comment when there is no bot summary at all", () => {
    const { botSummary, ...rest } = baseDecision;
    const comment = buildComment(rest as Decision, DEFAULT_CONFIG);
    expect(comment).toContain("Decision details");
    expect(comment).not.toContain("undefined");
  });
});
