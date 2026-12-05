import { z } from "zod";
import type { SystemOneAnswer, SystemOneQuestion, SystemOneResult } from "./types";

/**
 * Confirmed against a live clef-flash call (2026-12-05): both Clef and Jev return answer objects
 * shaped like this, including the "type" discriminator. Cloudflare additionally wraps the whole
 * thing in a `{ result, success, errors, messages }` Workers AI envelope, which callers (clef.ts)
 * must unwrap before handing the inner object to this parser - Jev does not use that envelope.
 */
const rawAnswerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("choice"),
    choice: z.string(),
    confidence: z.number(),
    probabilities: z.record(z.string(), z.number()),
  }),
  z.object({
    type: z.literal("score"),
    score: z.number(),
    confidence: z.number(),
    probabilities: z.record(z.string(), z.number()),
    legend: z.record(z.string(), z.string()).optional(),
  }),
  z.object({
    type: z.literal("noul"),
    noul: z.number(),
  }),
]);

const rawResponseSchema = z.object({
  answers: z.record(z.string(), rawAnswerSchema),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }).partial(),
});

export function parseSystemOneResponse(
  rawBody: unknown,
  questions: Record<string, SystemOneQuestion>
): SystemOneResult {
  const raw = rawResponseSchema.parse(rawBody);

  const answers: Record<string, SystemOneAnswer> = {};
  for (const [questionId, question] of Object.entries(questions)) {
    const rawAnswer = raw.answers[questionId];
    if (!rawAnswer) {
      throw new Error(`System One response is missing an answer for question "${questionId}"`);
    }
    if (rawAnswer.type !== question.type) {
      throw new Error(
        `System One answer for "${questionId}" has type "${rawAnswer.type}" but its question declared type "${question.type}"`
      );
    }
    answers[questionId] = toTypedAnswer(rawAnswer);
  }

  return {
    answers,
    usage: {
      inputTokens: raw.usage.input_tokens ?? 0,
      outputTokens: raw.usage.output_tokens ?? 0,
    },
  };
}

function toTypedAnswer(rawAnswer: z.infer<typeof rawAnswerSchema>): SystemOneAnswer {
  switch (rawAnswer.type) {
    case "choice":
      return { type: "choice", choice: rawAnswer.choice, confidence: rawAnswer.confidence, probabilities: rawAnswer.probabilities };
    case "score":
      return { type: "score", score: rawAnswer.score, confidence: rawAnswer.confidence, probabilities: rawAnswer.probabilities };
    case "noul":
      return { type: "noul", noul: rawAnswer.noul };
  }
}
