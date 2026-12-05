import * as core from "@actions/core";
import type { Decision } from "../decision";
import type { SieveConfig } from "../config";
import type { Octokit } from "./context";

const COMMENT_MARKER = "<!-- sieve-triage -->";

export async function applyDecision(
  octokit: Octokit,
  owner: string,
  repo: string,
  decision: Decision,
  config: SieveConfig,
  dryRun: boolean
): Promise<void> {
  if (dryRun) {
    await writeDryRunSummary(decision);
    return;
  }

  if (decision.labels.length > 0) {
    await octokit.rest.issues.addLabels({ owner, repo, issue_number: decision.number, labels: decision.labels });
  }

  if (decision.commentBody) {
    const body = config.escalation.include_telemetry_footer
      ? `${decision.commentBody}\n\n${buildTelemetryFooter(decision)}`
      : decision.commentBody;
    await upsertComment(octokit, owner, repo, decision.number, body);
  }
}

async function upsertComment(octokit: Octokit, owner: string, repo: string, issueNumber: number, body: string): Promise<void> {
  const fullBody = `${body}\n\n${COMMENT_MARKER}`;

  const comments = await octokit.paginate(octokit.rest.issues.listComments, { owner, repo, issue_number: issueNumber });
  const existing = comments.find((comment) => comment.body?.includes(COMMENT_MARKER));

  if (existing) {
    await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body: fullBody });
  } else {
    await octokit.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body: fullBody });
  }
}

function buildTelemetryFooter(decision: Decision): string {
  const confidenceValues = Object.values(decision.confidence);
  const minConfidence = confidenceValues.length > 0 ? Math.min(...confidenceValues).toFixed(2) : "n/a";
  return (
    `---\n<sub>Triaged by **Sieve** (\`${decision.telemetry.model}\`) in ${decision.telemetry.latencyMs}ms · ` +
    `Confidence: \`${minConfidence}\` · Escalated to LLM: **${decision.escalated ? "Yes" : "No"}**</sub>`
  );
}

async function writeDryRunSummary(decision: Decision): Promise<void> {
  core.summary
    .addHeading("Sieve Dry Run", 2)
    .addTable([
      [{ data: "Field", header: true }, { data: "Value", header: true }],
      ["Target", `${decision.targetType} #${decision.number}`],
      ["Labels", decision.labels.join(", ") || "(none)"],
      ["Escalated to LLM", String(decision.escalated)],
      ["Provider", decision.telemetry.provider],
      ["Latency (ms)", String(decision.telemetry.latencyMs)],
    ]);

  if (decision.commentBody) {
    core.summary.addDetails("Comment body", decision.commentBody);
  }

  await core.summary.write();
}
