import { describe, expect, it } from "vitest";
import { buildComment } from "../src/comment-template";
import { DEFAULT_CONFIG } from "../src/config";
import type { Decision } from "../src/decision";

const decision: Decision = { targetType: "pull_request", number: 3, labels: [], classification: "localized", botSummary: "Misleading claim of missing tests", escalated: false, reviewStatus: "triage_only", reviewReason: "not_configured", confidence: { risk_level: 0.4564, is_low_effort: 0.02, missing_tests: 0.0453 }, telemetry: { provider: "clef", model: "clef-flash", latencyMs: 209 } };

describe("PR reporting semantics", () => {
  it("reports low likelihood rather than pretending it is a concern", () => {
    const comment = buildComment(decision, DEFAULT_CONFIG);
    expect(comment).toContain("4.5% (below flag threshold)");
    expect(comment).not.toContain("Misleading claim");
    expect(comment).toContain("Triage completed; code review was not run");
    expect(comment).toContain("provider is not configured");
  });
  it("distinguishes class confidence from binary certainty", () => {
    const comment = buildComment(decision, DEFAULT_CONFIG);
    expect(comment).toContain("localized** (45.6% class confidence)");
    expect(comment).toContain("| risk_level | — | 45.6% |");
    expect(comment).toContain("| is_low_effort | 2.0% | 98.0% |");
    expect(comment).toContain("| missing_tests | 4.5% | 95.5% |");
    expect(comment).toContain("Lowest recorded certainty: `45.6%`");
    expect(comment).toContain("**Labels selected:** (none)");
  });
  it("preserves uncertainty at 0.5 and threshold flags at 0.9", () => {
    const comment = buildComment({...decision, confidence:{risk_level:0.95,is_low_effort:0.5,missing_tests:0.9}}, DEFAULT_CONFIG);
    expect(comment).toContain("90.0% (flagged by triage)");
    expect(comment).toContain("Lowest recorded certainty: `50.0%`");
  });
  it("reports diff analysis, not a complete review, and neutralizes mentions/markers", () => {
    const comment = buildComment({...decision, escalated:true,reviewStatus:"diff_analysis",reviewReason:undefined,commentBody:"@owner <!-- sieve-triage -->"},DEFAULT_CONFIG,"b".repeat(40));
    expect(comment).toContain("full repository-context code review was not run");
    expect(comment).not.toContain("@owner");
    expect(comment).not.toContain("<!-- sieve-triage -->");
    expect(comment).toContain("Triage snapshot:");
  });
  it("reports failed analysis without a clean result claim", () => {
    expect(buildComment({...decision,escalated:true,reviewStatus:"analysis_failed",reviewReason:"provider_error"},DEFAULT_CONFIG)).toContain("optional diff analysis failed");
  });
  it("preserves issue summary, collapsible details and opt-out telemetry", () => {
    const issue: Decision = { ...decision,targetType:"issue",classification:"bug",reviewStatus:undefined,reviewReason:undefined,confidence:{issue_type:0.9},botSummary:"Issue summary" };
    expect(buildComment(issue,DEFAULT_CONFIG)).toContain("Issue summary");
    const without = buildComment(issue,{...DEFAULT_CONFIG,escalation:{...DEFAULT_CONFIG.escalation,include_telemetry_footer:false}});
    expect(without).toContain("<summary>Decision details</summary>"); expect(without).not.toContain("Triaged by **Sieve**");
  });
});
