import { describe, expect, it } from "vitest";
import { summarizeDecision } from "../src/comment-bot";
import type { Decision } from "../src/decision";
import type { SystemTwoProvider } from "../src/providers/types";

const baseDecision: Decision = {
  targetType: "pull_request",
  number: 3,
  labels: ["needs-tests"],
  classification: "trivial",
  escalated: false,
  confidence: { risk_level: 0.4973, is_low_effort: 0.7674, missing_tests: 0.8958 },
  telemetry: { provider: "cloudflare-clef", model: "clef-flash", latencyMs: 500 },
};

function fakeBot(content: string): SystemTwoProvider {
  return {
    name: "fake-bot",
    complete: async () => ({ content, usage: { inputTokens: 0, outputTokens: 0 } }),
  };
}

function throwingBot(): SystemTwoProvider {
  return {
    name: "fake-bot",
    complete: async () => {
      throw new Error("network error");
    },
  };
}

describe("summarizeDecision", () => {
  it("returns the bot's trimmed summary on success", async () => {
    const summary = await summarizeDecision(baseDecision, fakeBot("  Tests look missing here.  "));
    expect(summary).toBe("Tests look missing here.");
  });

  it("falls back to a templated summary when the bot call throws", async () => {
    const summary = await summarizeDecision(baseDecision, throwingBot());
    expect(summary).toBe("Classified as **trivial**. Labels applied: needs-tests.");
  });

  it("falls back to a templated summary when the bot returns empty content", async () => {
    const summary = await summarizeDecision(baseDecision, fakeBot("   "));
    expect(summary).toBe("Classified as **trivial**. Labels applied: needs-tests.");
  });

  it("falls back with 'none' when no labels were applied", async () => {
    const summary = await summarizeDecision({ ...baseDecision, labels: [] }, throwingBot());
    expect(summary).toBe("Classified as **trivial**. Labels applied: none.");
  });
});
