import { z } from "zod";
import type { SystemOneAnswer, SystemOneQuestion, SystemOneResult } from "./types";

/**
 * Cloudflare advertises Clef/Clef-flash as schema-compatible with TypeSafe's Jev, so both
 * providers' responses are parsed with this one shape. If either vendor's wire format drifts
 * from the other, split this back into per-provider parsers.
 */
const rawAnswerSchema = z.union([
  z.object({ choice: z.string(), confidence: z.number()kk, probabilities: z.record(z.string(), z.number()) }),
  z.object({ score: z.number(), confidence: z.number(), probabilities: z.array(z.number()) }),
  z.object({ noul: z.number() }),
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
    answers[questionId] = toTypedAnswer(questionId, question, rawAnswer);
  }

  return {
    answers,
    usage: {
      inputTokens: raw.usage.input_tokens ?? 0,
      outputTokens: raw.usage.output_tokens ?? 0,
    },
  };
}

function toTypedAnswer(
  questionId: string,
  question: SystemOneQuestion,
  rawAnswer: z.infer<typeof rawAnswerSchema>
): SystemOneAnswer {
  if (question.type === "choice" && "choice" in rawAnswer) {
    return { type: "choice", choice: rawAnswer.choice, confidence: rawAnswer.confidence, probabilities: rawAnswer.probabilities };
  }
  if (question.type === "score" && "score" in rawAnswer) {
    return { type: "score", score: rawAnswer.score, confidence: rawAnswer.confidence, probabilities: rawAnswer.probabilities };
  }
  if (question.type === "noul" && "noul" in rawAnswer) {
    return { type: "noul", noul: rawAnswer.noul };
  }
  throw new Error(`System One answer for "${questionId}" does not match its question type "${question.type}"`);
}
