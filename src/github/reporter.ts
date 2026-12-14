import * as core from "@actions/core";
import type { Decision } from "../decision";
import type { SieveConfig } from "../config";
import { buildComment } from "../comment-template";
import type { Octokit } from "./context";

const COMMENT_MARKER = "<!-- sieve-triage -->";
const PLACEHOLDER_BODY = "🔍 **Sieve** is triaging this now — results will appear here shortly.";

/**
 * Posts the placeholder only if no marked comment exists yet - never overwrites one. Without
 * this, a repeat event (e.g. `issues: edited`, `pull_request: synchronize`) after the real
 * decision comment has already been posted would clobber it back to "triaging...".
 */
export async function postPlaceholderComment(octokit: Octokit, owner: string, repo: string, issueNumber: number): Promise<void> {
  const comments = await octokit.paginate(octokit.rest.issues.listComments, { owner, repo, issue_number: issueNumber });
  const existing = comments.find((comment) => comment.body?.includes(COMMENT_MARKER));
  if (existing) {
    return;
  }

  await octokit.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body: `${PLACEHOLDER_BODY}\n\n${COMMENT_MARKER}` });
}

export async function applyDecision(
  octokit: Octokit,
  owner: string,
  repo: string,
  decision: Decision,
  config: SieveConfig,
  dryRun: boolean
): Promise<void> {
  if (dryRun) {
    await writeDryRunSummary(decision, config);
    return;
  }

  if (decision.labels.length > 0) {
    await octokit.rest.issues.addLabels({ owner, repo, issue_number: decision.number, labels: decision.labels });
  }

  await upsertComment(octokit, owner, repo, decision.number, buildComment(decision, config));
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

async function writeDryRunSummary(decision: Decision, config: SieveConfig): Promise<void> {
  core.summary
    .addHeading("Sieve Dry Run", 2)
    .addTable([
      [{ data: "Field", header: true }, { data: "Value", header: true }],
      ["Target", `${decision.targetType} #${decision.number}`],
      ["Labels", decision.labels.join(", ") || "(none)"],
      ["Escalated to LLM", String(decision.escalated)],
      ["Provider", decision.telemetry.provider],
      ["Latency (ms)", String(decision.telemetry.latencyMs)],
    ])
    .addDetails("Comment that would be posted", buildComment(decision, config));

  await core.summary.write();
}
