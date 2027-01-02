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
    // Shape confirmed against a live clef-flash call on 2026-12-05 (after unwrapping Workers AI's
    // {result, success, errors, messages} envelope, which is clef.ts's job, not this parser's).
    const raw = {
      answers: {
        issue_type: { type: "choice", choice: "bug", confidence: 0.91, probabilities: { bug: 0.91, feature_request: 0.09 } },
        reproducibility: { type: "score", score: 2.1, confidence: 0.6, probabilities: { "0": 0.1, "1": 0.3, "2": 0.6 } },
        is_low_effort: { type: "noul", noul: 0.05 },
      },
      usage: { input_tokens: 120, output_tokens: 0 },
    };

    const result = parseSystemOneResponse(raw, questions);

    expect(result.answers.issue_type).toEqual({ type: "choice", choice: "bug", confidence: 0.91, probabilities: { bug: 0.91, feature_request: 0.09 } });
    expect(result.answers.reproducibility).toEqual({ type: "score", score: 2.1, confidence: 0.6, probabilities: { "0": 0.1, "1": 0.3, "2": 0.6 } });
    expect(result.answers.is_low_effort).toEqual({ type: "noul", noul: 0.05 });
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 0 });
  });

  it("accepts a score answer's optional legend field without erroring", () => {
    const raw = {
      answers: {
        issue_type: { type: "choice", choice: "bug", confidence: 0.91, probabilities: { bug: 0.91 } },
        reproducibility: {
          type: "score",
          score: 2,
          confidence: 0.6,
          probabilities: { "0": 0.1, "1": 0.3, "2": 0.6 },
          legend: { "0": "low", "1": "mid", "2": "high" },
        },
        is_low_effort: { type: "noul", noul: 0.05 },
      },
      usage: {},
    };
    expect(() => parseSystemOneResponse(raw, questions)).not.toThrow();
  });

  it("throws when a question in the request has no matching answer in the response", () => {
    const raw = { answers: {}, usage: {} };
    expect(() => parseSystemOneResponse(raw, questions)).toThrow(/missing an answer/);
  });

  it("throws when an answer's declared type does not match its question's type", () => {
    const raw = {
      answers: {
        issue_type: { type: "noul", noul: 0.5 }, // wrong type for a choice question
        reproducibility: { type: "score", score: 2, confidence: 0.6, probabilities: { "0": 0.1, "1": 0.3, "2": 0.6 } },
        is_low_effort: { type: "noul", noul: 0.05 },
      },
      usage: {},
    };
    expect(() => parseSystemOneResponse(raw, questions)).toThrow(/has type "noul" but its question declared type "choice"/);
  });

  it("rejects a response that doesn't match the expected wire shape at all", () => {
    expect(() => parseSystemOneResponse({ nonsense: true }, questions)).toThrow();
  });
});

describe("R1 probability boundaries", () => {
  it("rejects out-of-range Noul probability", () => {
    expect(() => parseSystemOneResponse({answers:{q:{type:"noul",noul:1.5}},usage:{}},{q:{type:"noul",instructions:"test"}})).toThrow();
  });
  it("rejects an unknown model choice", () => {
    expect(() => parseSystemOneResponse({answers:{q:{type:"choice",choice:"arbitrary",confidence:.8,probabilities:{arbitrary:.8}}},usage:{}},{q:{type:"choice",instructions:"test",criteria:{known:"Known"}}})).toThrow(/Unknown choice/);
  });
});
