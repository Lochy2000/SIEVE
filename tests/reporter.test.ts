import { describe, expect, it, vi } from "vitest";
import { postPlaceholderComment, applyDecision } from "../src/github/reporter";
import type { Octokit } from "../src/github/context";
import type { Decision, ReportTarget } from "../src/decision";
import { DEFAULT_CONFIG } from "../src/config";
const own = { login: "github-actions[bot]", type: "Bot" };
const foreign = { login: "contributor", type: "User" };
const marker = "<!-- sieve-triage -->";
const target: ReportTarget = { repository: "acme/widgets", repositoryId: 7, targetType: "issue", number: 7, runId: 80, runAttempt: 1 };
const decision: Decision = { targetType: "issue", number: 7, labels: ["bug"], escalated: false, confidence: {}, telemetry: { provider: "x", model: "x", latencyMs: 2 } };
function fakeOctokit(existingComments: Array<{ id: number; body?: string; user?: {login: string; type: string} }>) {
  const createComment = vi.fn(), updateComment = vi.fn(), addLabels = vi.fn();
  const get = vi.fn().mockResolvedValue({ data: { number: 7, state: "open" } });
  const octokit = { paginate: vi.fn().mockResolvedValue(existingComments), rest: { issues: { listComments: vi.fn(), createComment, updateComment, addLabels, get } } };
  return { octokit: octokit as unknown as Octokit, createComment, updateComment, addLabels, get };
}

describe("reporter", () => {
  it("creates a marked placeholder", async () => {
    const { octokit, createComment } = fakeOctokit([]);
    await postPlaceholderComment(octokit, "acme", "widgets", 7);
    expect(createComment).toHaveBeenCalledTimes(1);
    expect(createComment.mock.calls[0]?.[0].body).toContain(marker);
  });
  it("does not overwrite own existing marked comment", async () => {
    const { octokit, createComment } = fakeOctokit([{ id: 1, body: `Already decided\n${marker}`, user: own }]);
    await postPlaceholderComment(octokit, "acme", "widgets", 7);
    expect(createComment).not.toHaveBeenCalled();
  });
  it("ignores a foreign copied marker", async () => {
    const { octokit, createComment } = fakeOctokit([{ id: 2, body: marker, user: foreign }]);
    await postPlaceholderComment(octokit, "acme", "widgets", 7);
    expect(createComment).toHaveBeenCalledTimes(1);
  });
  it("updates only the owned bot comment", async () => {
    const { octokit, updateComment, createComment } = fakeOctokit([{ id: 2, body: marker, user: foreign }, { id: 3, body: marker, user: own }]);
    await applyDecision(octokit, "acme", "widgets", decision, DEFAULT_CONFIG, false, target);
    expect(updateComment).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 3 }));
    expect(createComment).not.toHaveBeenCalled();
  });
  it("does not mutate when target or labels mismatch", async () => {
    const { octokit, updateComment, createComment, addLabels } = fakeOctokit([]);
    await expect(applyDecision(octokit, "acme", "widgets", { ...decision, number: 8 }, DEFAULT_CONFIG, false, target)).rejects.toThrow(/target mismatch/);
    await expect(applyDecision(octokit, "acme", "widgets", { ...decision, labels: ["arbitrary"] }, DEFAULT_CONFIG, false, target)).rejects.toThrow(/unapproved/);
    expect(updateComment).not.toHaveBeenCalled(); expect(createComment).not.toHaveBeenCalled(); expect(addLabels).not.toHaveBeenCalled();
  });
  it("does not mutate closed or wrong issue", async () => {
    const { octokit, get, updateComment, createComment, addLabels } = fakeOctokit([]);
    get.mockResolvedValue({data:{number:7,state:"closed"}});
    await expect(applyDecision(octokit,"acme","widgets",decision,DEFAULT_CONFIG,false,target)).rejects.toThrow(/no longer/);
    expect(addLabels).not.toHaveBeenCalled(); expect(updateComment).not.toHaveBeenCalled(); expect(createComment).not.toHaveBeenCalled();
  });
});
