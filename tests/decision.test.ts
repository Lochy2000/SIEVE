import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindDecisionArtifact, readDecisionFile, validateDecisionArtifact, writeDecisionFile, type Decision, type ReportTarget } from "../src/decision";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "sieve-decision-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const target: ReportTarget = { targetType: "pull_request", number: 42, repository: "acme/widgets", repositoryId: 7, runId: 80, runAttempt: 1, baseSha: "a".repeat(40), headSha: "b".repeat(40) };
const decision: Decision = {
  targetType: "pull_request", number: 42, labels: ["area: auth"], commentBody: "hello", classification: "security",
  escalated: true, reviewStatus: "diff_analysis", confidence: { risk_level: 0.9 },
  telemetry: { provider: "cloudflare-clef", model: "clef-flash", latencyMs: 39 },
};
const artifact = { schemaVersion: 1, target, decision };

describe("decision artifact", () => {
  it("round-trips an identical versioned artifact and binds it to the event", async () => {
    const path = join(dir, "decision.json");
    await writeDecisionFile(decision, path, target);
    const result = await readDecisionFile(path);
    expect(result).toEqual(artifact);
    expect(bindDecisionArtifact(result, target)).toEqual(decision);
  });
  it.each([
    ["noninteger target", { ...decision, number: 4.5 }],
    ["negative target", { ...decision, number: -1 }],
    ["mismatched target", { ...decision, number: 43 }],
    ["invalid type", { ...decision, targetType: "not a PR" }],
    ["invalid summary", { ...decision, botSummary: {} }],
    ["invalid confidence", { ...decision, confidence: { risk_level: 1.2 } }],
    ["arbitrary signals", { ...decision, confidence: { spoof: 0.9 } }],
    ["wrong telemetry", { ...decision, telemetry: { provider: "x", model: "x", latencyMs: -1 } }],
    ["missing review status", { ...decision, reviewStatus: undefined }],
    ["contradictory status", { ...decision, reviewStatus: "triage_only" }],
    ["wrong classification", { ...decision, classification: "bug" }],
    ["arbitrary field", { ...decision, approve: true }],
    ["oversized body", { ...decision, commentBody: "x".repeat(16001) }],
  ])("rejects %s before reporting", async (_label, badDecision) => {
    const path = join(dir, "bad.json");
    await writeFile(path, JSON.stringify({ ...artifact, decision: badDecision }));
    await expect(readDecisionFile(path)).rejects.toThrow();
  });
  it("rejects legacy unbound artifacts and oversized inputs", async () => {
    const path = join(dir, "old.json");
    await writeFile(path, JSON.stringify(decision));
    await expect(readDecisionFile(path)).rejects.toThrow();
    await writeFile(path, " ".repeat(65 * 1024));
    await expect(readDecisionFile(path)).rejects.toThrow(/oversized/);
  });
  it.each([
    { repository: "elsewhere/widgets" }, { repositoryId: 8 }, { runId: 81 }, { runAttempt: 2 },
    { number: 43 }, { headSha: "c".repeat(40) }, { baseSha: "c".repeat(40) },
  ])("rejects mismatched trusted event identity %j", (change) => {
    const parsed = validateDecisionArtifact(artifact);
    expect(() => bindDecisionArtifact(parsed, { ...target, ...change } as ReportTarget)).toThrow(/trusted workflow event/);
  });
});
