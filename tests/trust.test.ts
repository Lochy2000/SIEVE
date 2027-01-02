import { describe, expect, it, vi } from "vitest";
import { targetFromEvent, assertCurrentTarget, assertAllowedLabels } from "../src/github/trust";
import { DEFAULT_CONFIG } from "../src/config";
import type { Decision } from "../src/decision";
import type { Octokit } from "../src/github/context";
const baseSha = "a".repeat(40), headSha = "b".repeat(40);
const repository = { id: 7, full_name: "acme/widgets" };
const pr = { number: 3, state: "open", draft: false, base: { sha: baseSha, repo: { id: 7 } }, head: { sha: headSha, repo: { id: 7 } } };
const event = { repository, pull_request: pr };
const bind = (payload: unknown, name = "pull_request") => targetFromEvent(name, payload, "acme", "widgets", 80, 1);
const target = bind(event);

describe("trusted event", () => {
  it("binds exact same-repo event snapshot", () => {
    expect(target).toEqual({ repository: "acme/widgets", repositoryId: 7, number: 3, targetType: "pull_request", runId: 80, runAttempt: 1, baseSha, headSha });
  });
  it("supports same-run issue events", () => {
    expect(bind({ repository, issue: { number: 8 } }, "issues")).toMatchObject({ targetType: "issue", number: 8, runId: 80 });
  });
  it.each([
    { ...event, repository: { ...repository, full_name: "other/widgets" } },
    { ...event, pull_request: { ...pr, head: { ...pr.head, repo: { id: 99 } } } },
    { ...event, pull_request: { ...pr, base: { ...pr.base, repo: { id: 99 } } } },
    { ...event, pull_request: { ...pr, draft: true } },
    { ...event, pull_request: { ...pr, state: "closed" } },
    { ...event, pull_request: { ...pr, head: { ...pr.head, sha: "notsha" } } },
  ])("rejects unsupported or invalid event identity", payload => expect(() => bind(payload)).toThrow());
  it("rejects workflow_run even if artifact claims an issue", () => expect(() => bind(event, "workflow_run")).toThrow(/Unsupported/));
  it("rejects issue-event PR target", () => expect(() => bind({ repository, issue: { number: 8, pull_request: {} } }, "issues")).toThrow());
});

describe("freshness and labels", () => {
  it.each([
    { ...pr, head: { ...pr.head, sha: "c".repeat(40) } },
    { ...pr, base: { ...pr.base, sha: "c".repeat(40) } },
    { ...pr, draft: true }, { ...pr, state: "closed" }, { ...pr, number: 4 },
    { ...pr, head: { ...pr.head, repo: { id: 9 } } },
  ])("refuses stale or unsupported PRs", async current => {
    const octokit = { rest: { pulls: { get: vi.fn().mockResolvedValue({ data: current }) } } } as unknown as Octokit;
    await expect(assertCurrentTarget(octokit, "acme", "widgets", target)).rejects.toThrow(/stale/);
  });
  it("allows matching snapshot", async () => {
    const octokit = { rest: { pulls: { get: vi.fn().mockResolvedValue({ data: pr }) } } } as unknown as Octokit;
    await expect(assertCurrentTarget(octokit, "acme", "widgets", target)).resolves.toBeUndefined();
  });
  it("does not allow arbitrary labels from a decision", () => {
    const d: Decision = { targetType: "pull_request", number: 3, labels: ["auto-approve"], escalated: false, confidence: {}, telemetry: { provider: "x", model: "x", latencyMs: 0 } };
    expect(() => assertAllowedLabels(d, DEFAULT_CONFIG)).toThrow(/unapproved label/);
    expect(() => assertAllowedLabels({ ...d, labels: ["needs-tests"] }, DEFAULT_CONFIG)).not.toThrow();
  });
});
