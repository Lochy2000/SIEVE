import { describe, expect, it } from "vitest";
import { parseSystemOneResponse } from "../src/providers/response-parser";
import type { SystemOneQuestion } from "../src/providers/types";

const questions: Record<string, SystemOneQuestion> = {
  issue_type: {
    type: "choice",
    instructions: "classify",
    criteria: { bug: "a bug", feature_request: "a feature" },
  },
  reproducibility: {
    type: "score",
    instructions: "rate",
    criteria: ["low", "mid", "high"],
  },
  is_low_effort: {
    type: "noul",
    instructions: "is it low effort",
  },
};

describe("parseSystemOneResponse", () => {
  it("normalizes a well-formed raw response into typed answers", () => {
    const raw = {
      answers: {
        issue_type: { choice: "bug", confidence: 0.91, probabilities: { bug: 0.91, feature_request: 0.09 } },
        reproducibility: { score: 2, confidence: 0.6, probabilities: [0.1, 0.3, 0.6] },
        is_low_effort: { noul: 0.05 },
      },
      usage: { input_tokens: 120, output_tokens: 0 },
    };

    const result = parseSystemOneResponse(raw, questions);

    expect(result.answers.issue_type).toEqual({ type: "choice", choice: "bug", confidence: 0.91, probabilities: { bug: 0.91, feature_request: 0.09 } });
    expect(result.answers.reproducibility).toEqual({ type: "score", score: 2, confidence: 0.6, probabilities: [0.1, 0.3, 0.6] });
    expect(result.answers.is_low_effort).toEqual({ type: "noul", noul: 0.05 });
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 0 });
  });

  it("throws when a question in the request has no matching answer in the response", () => {
    const raw = { answers: {}, usage: {} };
    expect(() => parseSystemOneResponse(raw, questions)).toThrow(/missing an answer/);
  });

  it("throws when an answer's shape does not match its question's declared type", () => {
    const raw = {
      answers: {
        issue_type: { noul: 0.5 }, // wrong shape for a choice question
        reproducibility: { score: 2, confidence: 0.6, probabilities: [0.1, 0.3, 0.6] },
        is_low_effort: { noul: 0.05 },
      },
      usage: {},
    };
    expect(() => parseSystemOneResponse(raw, questions)).toThrow(/does not match its question type/);
  });

  it("rejects a response that doesn't match the expected wire shape at all", () => {
    expect(() => parseSystemOneResponse({ nonsense: true }, questions)).toThrow();
  });
});
