import * as core from "@actions/core";
import * as github from "@actions/github";
import { summarizeDecision } from "./comment-bot";
import { loadConfig } from "./config";
import { readDecisionFile, writeDecisionFile, type Decision } from "./decision";
import { GitHubConfigSource, fetchIssueContext, fetchPullRequestContext, type Octokit } from "./github/context";
import { applyDecision, postPlaceholderComment } from "./github/reporter";
import { triageIssue } from "./pipelines/issue-triage";
import { triagePullRequest } from "./pipelines/pr-triage";
import { ClefProvider } from "./providers/clef";
import { JevProvider } from "./providers/jev";
import { OpenAiCompatProvider } from "./providers/openai-compat";
import type { SystemOneProvider, SystemTwoProvider } from "./providers/types";

async function run(): Promise<void> {
  const mode = core.getInput("mode") || "triage";

  if (mode === "report") {
    await runReportMode();
  } else if (mode === "placeholder") {
    await runPlaceholderMode();
  } else {
    await runTriageMode();
  }
}

async function runPlaceholderMode(): Promise<void> {
  const githubToken = core.getInput("github-token", { required: true });
  const dryRun = core.getBooleanInput("dry-run");
  const octokit = github.getOctokit(githubToken);
  const { owner, repo } = github.context.repo;

  const number = github.context.payload.issue?.number ?? github.context.payload.pull_request?.number;
  if (number === undefined) {
    throw new Error("No issue or pull request number found on the event payload");
  }

  if (dryRun) {
    core.info(`Dry run: would post placeholder comment on #${number}`);
    return;
  }

  try {
    await postPlaceholderComment(octokit, owner, repo, number);
  } catch (error) {
    // Fork PRs get a read-only GITHUB_TOKEN no matter what this job's `permissions:` block
    // declares. The placeholder is a nice-to-have, never something that should fail this job
    // and, through it, block sieve-report.yml's `workflow_run` conclusion gate.
    core.warning(`Could not post placeholder comment: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function runReportMode(): Promise<void> {
  const decisionFile = core.getInput("decision-file") || "decision.json";
  const githubToken = core.getInput("github-token", { required: true });
  const dryRun = core.getBooleanInput("dry-run");

  const octokit = github.getOctokit(githubToken);
  const { owner, repo } = github.context.repo;
  const config = await loadConfig(new GitHubConfigSource(octokit, owner, repo, await resolveDefaultBranch(octokit, owner, repo)), core.getInput("config-path") || ".github/sieve.yml");

  const decision = await readDecisionFile(decisionFile);
  await applyDecision(octokit, owner, repo, decision, config, dryRun);

  core.setOutput("escalated", String(decision.escalated));
}

async function runTriageMode(): Promise<void> {
  const githubToken = core.getInput("github-token", { required: true });
  const outputMode = core.getInput("output-mode") || "direct";
  const decisionFile = core.getInput("decision-file") || "decision.json";
  const dryRun = core.getBooleanInput("dry-run");

  const octokit = github.getOctokit(githubToken);
  const { owner, repo } = github.context.repo;
  const defaultBranch = await resolveDefaultBranch(octokit, owner, repo);
  const config = await loadConfig(new GitHubConfigSource(octokit, owner, repo, defaultBranch), core.getInput("config-path") || ".github/sieve.yml");

  const system1 = buildSystem1Provider();
  const system2 = buildSystem2Provider();

  let decision: Decision;

  if (github.context.eventName === "issues") {
    const issueNumber = github.context.payload.issue?.number;
    if (issueNumber === undefined) {
      throw new Error("No issue number found on the 'issues' event payload");
    }
    const issueContext = await fetchIssueContext(octokit, owner, repo, issueNumber);
    decision = await triageIssue(issueContext, config, system1, system2);
  } else if (github.context.eventName === "pull_request") {
    const prNumber = github.context.payload.pull_request?.number;
    if (prNumber === undefined) {
      throw new Error("No pull request number found on the 'pull_request' event payload");
    }
    const prContext = await fetchPullRequestContext(octokit, owner, repo, prNumber, config.preflight.max_diff_tokens_system1);
    decision = await triagePullRequest(prContext, config, system1, system2);
  } else {
    throw new Error(`Unsupported event: ${github.context.eventName}`);
  }

  if (config.comment_bot.enabled) {
    const bot = buildCommentBotProvider(config.comment_bot.model);
    if (bot) {
      decision.botSummary = await summarizeDecision(decision, bot);
    }
  }

  if (outputMode === "artifact") {
    await writeDecisionFile(decision, decisionFile);
  } else {
    await applyDecision(octokit, owner, repo, decision, config, dryRun);
  }

  core.setOutput("escalated", String(decision.escalated));
  if (decision.classification !== undefined) {
    core.setOutput("risk-level", decision.classification);
  }
}

async function resolveDefaultBranch(octokit: Octokit, owner: string, repo: string): Promise<string> {
  const payloadBranch = github.context.payload.repository?.default_branch;
  if (typeof payloadBranch === "string") {
    return payloadBranch;
  }
  const { data } = await octokit.rest.repos.get({ owner, repo });
  return data.default_branch;
}

function buildSystem1Provider(): SystemOneProvider {
  const provider = core.getInput("system1-provider") || "cloudflare";
  const model = core.getInput("system1-model") || undefined;

  if (provider === "typesafe") {
    return new JevProvider({
      apiKey: core.getInput("typesafe-api-key", { required: true }),
      model,
    });
  }

  return new ClefProvider({
    accountId: core.getInput("cloudflare-account-id", { required: true }),
    apiToken: core.getInput("cloudflare-api-token", { required: true }),
    model: model?.replace("@cf/cloudflare/", ""),
  });
}

function buildCommentBotProvider(model: string): SystemTwoProvider | undefined {
  const accountId = core.getInput("cloudflare-account-id");
  const apiToken = core.getInput("cloudflare-api-token");
  if (!accountId || !apiToken) {
    return undefined;
  }
  return new OpenAiCompatProvider({
    baseUrl: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`,
    apiKey: apiToken,
    model,
  });
}

function buildSystem2Provider(): SystemTwoProvider | undefined {
  const apiKey = core.getInput("llm-api-key");
  if (!apiKey) {
    return undefined;
  }
  return new OpenAiCompatProvider({
    baseUrl: core.getInput("llm-base-url") || "https://api.openai.com/v1",
    apiKey,
    model: core.getInput("llm-model") || "gpt-4o-mini",
  });
}

run().catch((error: unknown) => {
  core.setFailed(error instanceof Error ? error.message : String(error));
});
