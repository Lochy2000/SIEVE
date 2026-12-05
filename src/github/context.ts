import type * as github from "@actions/github";
import type { ConfigSource } from "../config";
import type { IssueContext } from "../pipelines/issue-triage";
import type { PullRequestContext } from "../pipelines/pr-triage";

export type Octokit = ReturnType<typeof github.getOctokit>;

/** Reads config strictly from the repo's default branch, never the PR head (see ARCHITECTURE.md Stage 0). */
export class GitHubConfigSource implements ConfigSource {
  constructor(
    private readonly octokit: Octokit,
    private readonly owner: string,
    private readonly repo: string,
    private readonly defaultBranch: string
  ) {}

  async fetchDefaultBranchFile(path: string): Promise<string | null> {
    try {
      const response = await this.octokit.rest.repos.getContent({
        owner: this.owner,
        repo: this.repo,
        path,
        ref: this.defaultBranch,
      });
      if (Array.isArray(response.data) || !("content" in response.data)) {
        return null;
      }
      return Buffer.from(response.data.content, "base64").toString("utf-8");
    } catch (error) {
      if (isNotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && (error as { status: unknown }).status === 404;
}

export async function fetchIssueContext(octokit: Octokit, owner: string, repo: string, issueNumber: number): Promise<IssueContext> {
  const { data } = await octokit.rest.issues.get({ owner, repo, issue_number: issueNumber });
  return {
    number: issueNumber,
    title: data.title,
    body: data.body ?? "",
  };
}

/** Rough chars-per-token estimate used only to size the diff truncation; not an exact tokenizer. */
const CHARS_PER_TOKEN_ESTIMATE = 4;

export async function fetchPullRequestContext(
  octokit: Octokit,
  owner: string,
  repo: string,
  prNumber: number,
  maxDiffTokens: number
): Promise<PullRequestContext> {
  // Read-only metadata/diff via the API only - never actions/checkout on the PR head.
  const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
  const files = await octokit.paginate(octokit.rest.pulls.listFiles, { owner, repo, pull_number: prNumber });

  const changedFilePaths = files.map((file) => file.filename);
  const diffLineCount = files.reduce((total, file) => total + file.additions + file.deletions, 0);

  const rawDiff = files.map((file) => `diff --git a/${file.filename} b/${file.filename}\n${file.patch ?? "(binary or too large for a patch)"}`).join("\n");

  const maxChars = maxDiffTokens * CHARS_PER_TOKEN_ESTIMATE;
  const truncatedDiff = rawDiff.length > maxChars ? `${rawDiff.slice(0, maxChars)}\n... (truncated)` : rawDiff;

  return {
    number: prNumber,
    title: pr.title,
    body: pr.body ?? "",
    authorLogin: pr.user?.login ?? "",
    changedFilePaths,
    diffLineCount,
    truncatedDiff,
  };
}
