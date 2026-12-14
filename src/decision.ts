import { readFile, writeFile } from "node:fs/promises";

export interface Decision {
  targetType: "issue" | "pull_request";
  /** Validated as a positive integer wherever a Decision is read back in from an artifact. */
  number: number;
  labels: string[];
  commentBody?: string;
  /** issue_type for issues, risk_level for pull requests - the headline Stage 1 classification. */
  classification?: string;
  /** Plain-English summary from the cheap comment-bot model (M8). Absent if that step failed or is disabled. */
  botSummary?: string;
  escalated: boolean;
  confidence: Record<string, number>;
  telemetry: {
    provider: string;
    model: string;
    latencyMs: number;
  };
}

export async function writeDecisionFile(decision: Decision, path: string): Promise<void> {
  await writeFile(path, JSON.stringify(decision, null, 2), "utf-8");
}

/**
 * Reads a decision artifact produced by a prior (untrusted) job. The contents are treated as
 * data only: every field is validated by shape/type here, nothing is executed or evaluated.
 */
export async function readDecisionFile(path: string): Promise<Decision> {
  const raw = await readFile(path, "utf-8");
  const parsed: unknown = JSON.parse(raw);
  return validateDecision(parsed);
}

function validateDecision(value: unknown): Decision {
  if (typeof value !== "object" || value === null) {
    throw new Error("Decision file does not contain a JSON object");
  }
  const candidate = value as Record<string, unknown>;

  if (candidate.targetType !== "issue" && candidate.targetType !== "pull_request") {
    throw new Error(`Decision file has an invalid targetType: ${String(candidate.targetType)}`);
  }
  if (typeof candidate.number !== "number" || !Number.isInteger(candidate.number) || candidate.number <= 0) {
    throw new Error(`Decision file has an invalid number: ${String(candidate.number)}`);
  }
  if (!Array.isArray(candidate.labels) || !candidate.labels.every((label) => typeof label === "string")) {
    throw new Error("Decision file has an invalid labels array");
  }
  if (candidate.commentBody !== undefined && typeof candidate.commentBody !== "string") {
    throw new Error("Decision file has an invalid commentBody");
  }
  if (candidate.classification !== undefined && typeof candidate.classification !== "string") {
    throw new Error("Decision file has an invalid classification");
  }
  if (candidate.botSummary !== undefined && typeof candidate.botSummary !== "string") {
    throw new Error("Decision file has an invalid botSummary");
  }
  if (typeof candidate.escalated !== "boolean") {
    throw new Error("Decision file has an invalid escalated flag");
  }

  return {
    targetType: candidate.targetType,
    number: candidate.number,
    labels: candidate.labels as string[],
    commentBody: candidate.commentBody as string | undefined,
    classification: candidate.classification as string | undefined,
    botSummary: candidate.botSummary as string | undefined,
    escalated: candidate.escalated,
    confidence: (candidate.confidence as Record<string, number>) ?? {},
    telemetry: (candidate.telemetry as Decision["telemetry"]) ?? { provider: "unknown", model: "unknown", latencyMs: 0 },
  };
}
