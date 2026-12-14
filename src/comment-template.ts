import type { Decision } from "./decision";
import type { SieveConfig } from "./config";

const HEADER = "🔍 **Sieve**";

/**
 * Builds the full comment body for a Decision. Every triage gets this now (not just escalations
 * or low-reproducibility issues) - see docs/ROADMAP.md M8. Kept as a pure function so the
 * formatting is unit-testable without touching GitHub.
 */
export function buildComment(decision: Decision, config: SieveConfig): string {
  const parts: string[] = [HEADER];

  if (decision.botSummary) {
    parts.push(decision.botSummary);
  }

  // The needs-info checklist (issues) or Stage 2 deep review (PRs), when present.
  if (decision.commentBody) {
    parts.push(decision.commentBody);
  }

  parts.push(buildDetailsSection(decision));

  if (config.escalation.include_telemetry_footer) {
    parts.push(buildTelemetryFooter(decision));
  }

  return parts.join("\n\n");
}

function buildDetailsSection(decision: Decision): string {
  const confidenceRows = Object.entries(decision.confidence)
    .map(([key, value]) => `| ${key} | ${value.toFixed(2)} |`)
    .join("\n");

  const lines = [
    "<details>",
    "<summary>Decision details</summary>",
    "",
    `**Classification:** ${decision.classification ?? "n/a"}`,
    `**Labels applied:** ${decision.labels.join(", ") || "(none)"}`,
  ];

  if (confidenceRows.length > 0) {
    lines.push("", "| Check | Confidence |", "| --- | --- |", confidenceRows);
  }

  lines.push("", "</details>");
  return lines.join("\n");
}

function buildTelemetryFooter(decision: Decision): string {
  const confidenceValues = Object.values(decision.confidence);
  const minConfidence = confidenceValues.length > 0 ? Math.min(...confidenceValues).toFixed(2) : "n/a";
  return (
    `---\n<sub>Triaged by **Sieve** (\`${decision.telemetry.model}\`) in ${decision.telemetry.latencyMs}ms · ` +
    `Confidence: \`${minConfidence}\` · Escalated to LLM: **${decision.escalated ? "Yes" : "No"}**</sub>`
  );
}
