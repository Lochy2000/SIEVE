import { ReportTargetSchema, type ReportTarget, type Decision } from "../decision";
import type { SieveConfig } from "../config";
import type { Octokit } from "./context";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => typeof v === "object" && v !== null && !Array.isArray(v) ? v as Obj : {};

/** Report and analyse only same-run events. No identity derives from the decision artifact. */
export function targetFromEvent(eventName: string, payload: unknown, owner: string, repo: string, runId: number, runAttempt: number): ReportTarget {
  const p = obj(payload);
  const repository = obj(p.repository);
  const fullName = `${owner}/${repo}`;
  if (repository.full_name !== fullName) throw new Error("Workflow event repository mismatch");
  const common = { repository: fullName, repositoryId: repository.id, runId, runAttempt };
  if (eventName === "issues") {
    const issue = obj(p.issue);
    if (issue.pull_request !== undefined) throw new Error("Issue event cannot target a pull request");
    return ReportTargetSchema.parse({ ...common, targetType: "issue", number: issue.number });
  }
  if (eventName === "pull_request") {
    const pr = obj(p.pull_request);
    const head = obj(pr.head), base = obj(pr.base);
    if (pr.draft !== false || pr.state !== "open" || obj(head.repo).id !== repository.id || obj(base.repo).id !== repository.id) {
      throw new Error("Only open, non-draft same-repository PRs are supported");
    }
    return ReportTargetSchema.parse({ ...common, targetType: "pull_request", number: pr.number ?? p.number, headSha: head.sha, baseSha: base.sha });
  }
  throw new Error("Unsupported reporting event; workflow_run artifacts are not trusted");
}

/** Current base/head must still be the same snapshots. Recheck before publishing. */
export async function assertCurrentTarget(octokit: Octokit, owner: string, repo: string, expected: ReportTarget): Promise<void> {
  if (expected.repository !== `${owner}/${repo}`) throw new Error("Report target repository mismatch");
  if (expected.targetType === "pull_request") {
    const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: expected.number });
    if (pr.number !== expected.number || pr.state !== "open" || pr.draft !== false || pr.head.repo?.id !== expected.repositoryId || pr.base.repo?.id !== expected.repositoryId ||
      pr.head.sha !== expected.headSha || pr.base.sha !== expected.baseSha) {
      throw new Error("PR snapshot is stale or no longer supported; stopped reporting");
    }
  } else {
    const { data: issue } = await octokit.rest.issues.get({ owner, repo, issue_number: expected.number });
    if (issue.number !== expected.number || issue.pull_request !== undefined || issue.state !== "open") {
      throw new Error("Issue target is no longer an open issue; no report was applied");
    }
  }
}

export function assertAllowedLabels(decision: Decision, config: SieveConfig): void {
  const allowed = new Set(config.subsystems.map(s => s.label));
  if (decision.targetType === "issue") {
    for (const label of ["bug", "feature_request", "question", "docs", config.issues.needs_info_label]) allowed.add(label);
  } else {
    for (const label of [config.preflight.oversized_label, config.preflight.sensitive_label]) allowed.add(label);
    if (config.pull_requests.flag_low_effort) allowed.add(config.pull_requests.low_effort_label);
    if (config.pull_requests.flag_missing_tests) allowed.add(config.pull_requests.missing_tests_label);
  }
  if (decision.labels.some(label => !allowed.has(label))) throw new Error("Decision contains an unapproved label");
}
