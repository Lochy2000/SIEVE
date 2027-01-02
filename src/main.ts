import * as core from "@actions/core";
import * as github from "@actions/github";
import { summarizeDecision } from "./comment-bot";
import { loadConfig } from "./config";
import { bindDecisionArtifact, readDecisionFile, validateDecisionArtifact, writeDecisionFile, type Decision, type ReportTarget } from "./decision";
import { GitHubConfigSource, fetchIssueContext, fetchPullRequestContext, type Octokit } from "./github/context";
import { applyDecision, postPlaceholderComment } from "./github/reporter";
import { assertAllowedLabels, assertCurrentTarget, targetFromEvent } from "./github/trust";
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
  } else if (mode === "triage") {
    await runTriageMode();
  } else {
    throw new Error("Unsupported Sieve mode");
  }
}

async function runPlaceholderMode(): Promise<void> {
  const githubToken = core.getInput("github-token", { required: true });
  const dryRun = core.getBooleanInput("dry-run");
  const octokit = github.getOctokit(githubToken);
  const { owner, repo } = github.context.repo;

  const target = currentEventTarget(owner, repo);
  const number = target.number;
  await assertCurrentTarget(octokit, owner, repo, target);
  if (dryRun) {
    core.info(`Dry run: would post placeholder comment on #${number}`);
    return;
  }

  try {
    await postPlaceholderComment(octokit, owner, repo, number);
  } catch (error) {
    // Placeholder is best effort; never echo a provider or API response body.
    core.warning("Could not post placeholder comment");
  }
}

async function runReportMode(): Promise<void> {
  const decisionFile = core.getInput("decision-file") || "decision.json";
  const githubToken = core.getInput("github-token", { required: true });
  const dryRun = core.getBooleanInput("dry-run");

  const octokit = github.getOctokit(githubToken);
  const { owner, repo } = github.context.repo;
  const config = await loadConfig(new GitHubConfigSource(octokit, owner, repo, await resolveDefaultBranch(octokit, owner, repo)), core.getInput("config-path") || ".github/sieve.yml");

  const target = currentEventTarget(owner, repo);
  const decision = bindDecisionArtifact(await readDecisionFile(decisionFile), target);
  await applyDecision(octokit, owner, repo, decision, config, dryRun, target);

  core.setOutput("escalated", String(decision.escalated));
}

async function runTriageMode(): Promise<void> {
  const githubToken = core.getInput("github-token", { required: true });
  const outputMode = core.getInput("output-mode") || "direct";
  const decisionFile = core.getInput("decision-file") || "decision.json";
  if (outputMode !== "artifact" && outputMode !== "direct") throw new Error("Unsupported Sieve output mode");
  const dryRun = core.getBooleanInput("dry-run");

  const octokit = github.getOctokit(githubToken);
  const { owner, repo } = github.context.repo;
  const defaultBranch = await resolveDefaultBranch(octokit, owner, repo);
  const config = await loadConfig(new GitHubConfigSource(octokit, owner, repo, defaultBranch), core.getInput("config-path") || ".github/sieve.yml");

  const target = currentEventTarget(owner, repo);
  await assertCurrentTarget(octokit, owner, repo, target);
  const system1 = buildSystem1Provider();
  const system2 = buildSystem2Provider();

  let decision: Decision;

  if (github.context.eventName === "issues") {
    const issueNumber = target.number;
    const issueContext = await fetchIssueContext(octokit, owner, repo, issueNumber);
    decision = await triageIssue(issueContext, config, system1, system2);
  } else if (github.context.eventName === "pull_request") {
    const prNumber = target.number;
    const prContext = await fetchPullRequestContext(octokit, owner, repo, prNumber, config.preflight.max_diff_tokens_system1);
    await assertCurrentTarget(octokit, owner, repo, target);
    decision = await triagePullRequest(prContext, config, system1, system2);
  } else {
    throw new Error(`Unsupported event: ${github.context.eventName}`);
  }

  // PR summaries are deterministic so a second model cannot conflate risk and certainty.
  if (config.comment_bot.enabled && decision.targetType === "issue") {
    const bot = buildCommentBotProvider(config.comment_bot.model);
    if (bot) {
      decision.botSummary = await summarizeDecision(decision, bot);
    }
  }

  await assertCurrentTarget(octokit, owner, repo, target);
  assertAllowedLabels(decision, config);
  validateDecisionArtifact({ schemaVersion: 1, target, decision });
  if (outputMode === "artifact") {
    await writeDecisionFile(decision, decisionFile, target);
  } else {
    await applyDecision(octokit, owner, repo, decision, config, dryRun, target);
  }

  core.setOutput("escalated", String(decision.escalated));
  if (decision.classification !== undefined) {
    core.setOutput("risk-level", decision.classification);
  }
}

function currentEventTarget(owner: string, repo: string): ReportTarget {
  return targetFromEvent(github.context.eventName, github.context.payload, owner, repo, github.context.runId, Number(process.env.GITHUB_RUN_ATTEMPT));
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
