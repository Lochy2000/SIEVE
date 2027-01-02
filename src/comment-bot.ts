import type { Decision } from "./decision";
import type { SystemTwoProvider } from "./providers/types";

const SYSTEM_PROMPT =
  "You write the one-paragraph summary at the top of an automated PR/issue triage comment on " +
  "GitHub. You're given a JSON object describing what a fast classifier already decided (risk " +
  "level or issue type, confidence scores, which labels got applied). Write 2-3 short sentences " +
  "a developer would actually want to read before opening the diff. Say what matters and why " +
  "(e.g. what's missing, what's risky), not a readout of the JSON - never write phrases like " +
  "\"confidence score of\" or \"indicating\". No preamble, no markdown headers, no restating the " +
  "raw numbers verbatim (the exact numbers are shown elsewhere in the comment already).";

/**
 * Runs on every triage (not just escalations) since the model behind this is ~1 Neuron per call -
 * effectively free. If the call fails for any reason, falls back to a plain templated sentence
 * built from data we already have, so a flaky/misconfigured comment-bot never breaks triage itself.
 */
export async function summarizeDecision(decision: Decision, bot: SystemTwoProvider): Promise<string> {
  try {
    const result = await bot.complete({
      systemPrompt: SYSTEM_PROMPT,
      userContent: JSON.stringify({
        targetType: decision.targetType,
        classification: decision.classification,
        labels: decision.labels,
        confidence: decision.confidence,
      }),
    });
    const content = result.content.trim();
    return content.length > 0 ? content.slice(0, 2000) : fallbackSummary(decision);
  } catch {
    return fallbackSummary(decision);
  }
}

function fallbackSummary(decision: Decision): string {
  const classification = decision.classification ?? "unclassified";
  const labels = decision.labels.length > 0 ? decision.labels.join(", ") : "none";
  return `Classified as **${classification}**. Labels applied: ${labels}.`;
}
