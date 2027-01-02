import type { Decision } from "./decision";
import type { SieveConfig } from "./config";

const HEADER = "🔍 **Sieve**";
const binarySignal = (key: string) => key === "is_low_effort" || key === "missing_tests";
const certainty = (key: string, value: number) => binarySignal(key) ? Math.max(value, 1 - value) : value;
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

// Model summaries/analysis are untrusted presentation data. Disable mentions, links,
// HTML and comment markers before embedding them in our bot-owned comment.
export function safeText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .replace(/\\/g, "\\\\").replace(/`/g, "\\`")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/@/g, "@\u200b").replace(/\[/g, "\\[").replace(/\]/g, "\\]")
    .replace(/https?:\/\//gi, match => match.replace(":", ":\u200b")).replace(/www\./gi, "www.\u200b").slice(0, 32000);
}

const reasons: Record<NonNullable<Decision["reviewReason"]>, string> = {
  not_configured: "The deeper analysis provider is not configured.", disabled: "Escalation is disabled.",
  oversized: "The diff exceeds the configured review size.", not_warranted: "No escalation was selected by triage.",
  provider_error: "The deeper analysis provider failed.", empty_response: "The deeper analysis provider returned no findings text.",
};
export function buildPrSummary(decision: Decision, config: SieveConfig): string {
  const status = decision.reviewStatus ?? "triage_only";
  if (status === "triage_disabled") return "PR triage is disabled. Code review was not run.";
  const risk = decision.classification ? `Classified as **${safeText(decision.classification)}**${decision.confidence.risk_level === undefined ? "" : ` (${percent(decision.confidence.risk_level)} class confidence)`}.` : "No risk classification was returned.";
  const p = decision.confidence.missing_tests;
  const test = p === undefined ? "Test-gap check unavailable." : `Estimated test-gap likelihood: ${percent(p)} (${p >= config.thresholds.min_confidence ? "flagged by triage" : "below flag threshold"}).`;
  const review = status === "diff_analysis" ? "Optional diff analysis completed; full repository-context code review was not run." : status === "analysis_failed" ? "Triage completed; optional diff analysis failed. Code review was not run." : "Triage completed; code review was not run.";
  return [risk, test, review, decision.reviewReason ? reasons[decision.reviewReason] : ""].filter(Boolean).join(" ");
}

export function buildComment(decision: Decision, config: SieveConfig, reviewedHead?: string): string {
  const parts = [HEADER];
  if (decision.targetType === "pull_request") parts.push(buildPrSummary(decision, config));
  else if (decision.botSummary) parts.push(safeText(decision.botSummary));
  if (decision.commentBody) {
    if (decision.targetType === "pull_request") parts.push(`**Optional diff analysis (not a complete code review):**\n\n${safeText(decision.commentBody)}`);
    else parts.push(safeText(decision.commentBody));
  }
  parts.push(buildDetailsSection(decision));
  if (reviewedHead) parts.push(`Triage snapshot: \`${reviewedHead}\`.`);
  if (config.escalation.include_telemetry_footer) parts.push(buildTelemetryFooter(decision));
  return parts.join("\n\n");
}

function buildDetailsSection(decision: Decision): string {
  const rows = Object.entries(decision.confidence).map(([key, value]) => `| ${safeText(key)} | ${binarySignal(key) ? percent(value) : "—"} | ${percent(certainty(key, value))} |`);
  const lines = ["<details>", "<summary>Decision details</summary>", "", `**Classification:** ${safeText(decision.classification ?? "n/a")}`, `**Labels selected:** ${decision.labels.map(safeText).join(", ") || "(none)"}`];
  if (rows.length) lines.push("", "| Check | Estimated yes likelihood | Decision certainty |", "| --- | --- | --- |", ...rows);
  lines.push("", "</details>");
  return lines.join("\n");
}
function buildTelemetryFooter(decision: Decision): string {
  const values = Object.entries(decision.confidence).map(([key, value]) => certainty(key, value));
  const min = values.length ? percent(Math.min(...values)) : "n/a";
  return `---\n<sub>Triaged by **Sieve** (\`${safeText(decision.telemetry.model)}\`) in ${decision.telemetry.latencyMs}ms · Lowest recorded certainty: \`${min}\` · Escalation attempted: **${decision.escalated ? "Yes" : "No"}**</sub>`;
}
