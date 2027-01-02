import * as core from "@actions/core";
import type { Decision, ReportTarget } from "../decision";
import type { SieveConfig } from "../config";
import { buildComment, safeText } from "../comment-template";
import type { Octokit } from "./context";
import { assertAllowedLabels, assertCurrentTarget } from "./trust";

const COMMENT_MARKER = "<!-- sieve-triage -->";
const PLACEHOLDER_BODY = "🔍 **Sieve** is triaging this now — results will appear here shortly.";

/** Only the GitHub Actions bot's own marked comments may be updated. */
function isOwnComment(comment: { body?: string | null; user?: { login?: string; type?: string } | null }): boolean {
  return comment.user?.login === "github-actions[bot]" && comment.user.type === "Bot" && comment.body?.trimEnd().endsWith(COMMENT_MARKER) === true;
}

export async function postPlaceholderComment(octokit: Octokit, owner: string, repo: string, issueNumber: number): Promise<void> {
  const comments = await octokit.paginate(octokit.rest.issues.listComments, { owner, repo, issue_number: issueNumber });
  if (comments.some(isOwnComment)) return;
  await octokit.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body: `${PLACEHOLDER_BODY}\n\n${COMMENT_MARKER}` });
}

/** Expected target comes from a verified same-run event, never from the artifact. */
export async function applyDecision(octokit: Octokit, owner: string, repo: string, decision: Decision, config: SieveConfig, dryRun: boolean, target: ReportTarget): Promise<void> {
  if (decision.number !== target.number || decision.targetType !== target.targetType) throw new Error("Decision target mismatch");
  assertAllowedLabels(decision, config);
  await assertCurrentTarget(octokit, owner, repo, target);
  const body = buildComment(decision, config, target.targetType === "pull_request" ? target.headSha : undefined);
  if (dryRun) {
    await writeDryRunSummary(decision, body);
    return;
  }
  if (decision.labels.length) {
    await octokit.rest.issues.addLabels({ owner, repo, issue_number: target.number, labels: [...new Set(decision.labels)] });
  }
  // Recheck after network operations, before editing the comment. GitHub issue comments
  // are not atomic with head changes, so the exact snapshot is also displayed in the body.
  const comments = await octokit.paginate(octokit.rest.issues.listComments, { owner, repo, issue_number: target.number });
  const existing = comments.find(isOwnComment);
  await assertCurrentTarget(octokit, owner, repo, target);
  const fullBody = `${body}\n\n${COMMENT_MARKER}`;
  if (existing) await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body: fullBody });
  else await octokit.rest.issues.createComment({ owner, repo, issue_number: target.number, body: fullBody });
}

async function writeDryRunSummary(decision: Decision, body: string): Promise<void> {
  core.summary.addHeading("Sieve Dry Run", 2).addTable([
    [{ data: "Field", header: true }, { data: "Value", header: true }],
    ["Target", `${decision.targetType} #${decision.number}`],
    ["Labels", decision.labels.map(safeText).join(", ") || "(none)"],
    ["Escalation attempted", String(decision.escalated)],
    ["Review status", decision.reviewStatus ?? "issue triage"],
    ["Provider", safeText(decision.telemetry.provider)],
    ["Latency (ms)", String(decision.telemetry.latencyMs)],
  ]).addDetails("Comment that would be posted", body);
  await core.summary.write();
}
