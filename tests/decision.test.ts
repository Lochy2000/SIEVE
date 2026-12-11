import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionFile, writeDecisionFile, type Decision } from "../src/decision";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "sieve-decision-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const sampleDecision: Decision = {
  targetType: "pull_request",
  number: 42,
  labels: ["area: auth"],
  commentBody: "hello",
  classification: "security",
  botSummary: "This PR touches auth code and was flagged as security risk.",
  escalated: true,
  confidence: { risk_level: 0.9 },
  telemetry: { provider: "cloudflare-clef", model: "clef-flash", latencyMs: 39 },
};

describe("decision file round-trip", () => {
  it("writes and reads back an identical decision", async () => {
    const path = join(dir, "decision.json");
    await writeDecisionFile(sampleDecision, path);
    const roundTripped = await readDecisionFile(path);
    expect(roundTripped).toEqual(sampleDecision);
  });

  it("rejects a decision file with a non-integer issue/PR number", async () => {
    const path = join(dir, "bad.json");
    await writeDecisionFile({ ...sampleDecision, number: 4.5 }, path);
    await expect(readDecisionFile(path)).rejects.toThrow(/invalid number/);
  });

  it("rejects a decision file with a negative issue/PR number", async () => {
    const path = join(dir, "bad.json");
    await writeDecisionFile({ ...sampleDecision, number: -1 }, path);
    await expect(readDecisionFile(path)).rejects.toThrow(/invalid number/);
  });

  it("rejects a decision file with an invalid targetType", async () => {
    const path = join(dir, "bad.json");
    const raw = JSON.stringify({ ...sampleDecision, targetType: "<script>evil()</script>" });
    await writeFileRaw(path, raw);
    await expect(readDecisionFile(path)).rejects.toThrow(/invalid targetType/);
  });

  it("rejects a decision file with a non-string botSummary", async () => {
    const path = join(dir, "bad.json");
    const raw = JSON.stringify({ ...sampleDecision, botSummary: { not: "a string" } });
    await writeFileRaw(path, raw);
    await expect(readDecisionFile(path)).rejects.toThrow(/invalid botSummary/);
  });
});

async function writeFileRaw(path: string, contents: string): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, contents, "utf-8");
}
