import { readFile, lstat, writeFile } from "node:fs/promises";
import { z } from "zod";

export const ReviewStatusSchema = z.enum(["triage_only", "diff_analysis", "analysis_failed", "triage_disabled"]);
const ReviewReasonSchema = z.enum(["not_configured", "disabled", "oversized", "not_warranted", "provider_error", "empty_response"]);
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;

const probability = z.number().finite().min(0).max(1);
const ConfidenceSchema = z.object({
  risk_level: probability.optional(), is_low_effort: probability.optional(), missing_tests: probability.optional(),
  issue_type: probability.optional(), reproducibility: probability.optional(), urgency: probability.optional(),
  subsystem: probability.optional(),
}).strict();
const prClasses = ["trivial", "localized", "architectural", "security"] as const;
const issueClasses = ["bug", "feature_request", "question", "docs"] as const;
const DecisionSchema = z.object({
  targetType: z.enum(["issue", "pull_request"]),
  number: z.number().int().positive().safe(),
  labels: z.array(z.string().min(1).max(100)).max(32),
  commentBody: z.string().max(16000).optional(),
  classification: z.enum([...prClasses, ...issueClasses]).optional(),
  botSummary: z.string().max(2000).optional(),
  escalated: z.boolean(),
  reviewStatus: ReviewStatusSchema.optional(),
  reviewReason: ReviewReasonSchema.optional(),
  confidence: ConfidenceSchema,
  telemetry: z.object({ provider: z.string().min(1).max(128), model: z.string().min(1).max(128), latencyMs: z.number().finite().nonnegative() }).strict(),
}).strict().superRefine((decision, ctx) => {
  const allowed = decision.targetType === "pull_request" ? prClasses : issueClasses;
  if (decision.classification && !(allowed as readonly string[]).includes(decision.classification)) {
    ctx.addIssue({ code: "custom", path: ["classification"], message: "Classification does not match target type" });
  }
  const forbidden = decision.targetType === "pull_request" ? ["issue_type", "reproducibility", "urgency"] : ["risk_level", "is_low_effort", "missing_tests"];
  if (forbidden.some(key => Object.prototype.hasOwnProperty.call(decision.confidence, key))) {
    ctx.addIssue({ code: "custom", path: ["confidence"], message: "Signal does not match target type" });
  }
  if (decision.targetType === "pull_request" && !decision.reviewStatus) {
    ctx.addIssue({ code: "custom", path: ["reviewStatus"], message: "PR review status is required" });
  }
  if ((decision.reviewStatus === "diff_analysis" || decision.reviewStatus === "analysis_failed") !== decision.escalated && decision.targetType === "pull_request") {
    ctx.addIssue({ code: "custom", path: ["reviewStatus"], message: "PR review status and escalation disagree" });
  }
});

// Internal decisions keep optional classification/status for issue triage and tests;
// the artifact schema strictly validates the cross-job contract.
export interface Decision {
  targetType: "issue" | "pull_request";
  number: number;
  labels: string[];
  commentBody?: string;
  classification?: string;
  botSummary?: string;
  escalated: boolean;
  reviewStatus?: ReviewStatus;
  reviewReason?: z.infer<typeof ReviewReasonSchema>;
  confidence: Record<string, number>;
  telemetry: { provider: string; model: string; latencyMs: number };
}

const commonTarget = {
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).max(200),
  repositoryId: z.number().int().positive().safe(),
  number: z.number().int().positive().safe(),
  runId: z.number().int().positive().safe(),
  runAttempt: z.number().int().positive().safe(),
};
const sha = z.string().regex(/^[0-9a-f]{40}$/);
export const ReportTargetSchema = z.discriminatedUnion("targetType", [
  z.object({ ...commonTarget, targetType: z.literal("issue") }).strict(),
  z.object({ ...commonTarget, targetType: z.literal("pull_request"), baseSha: sha, headSha: sha }).strict(),
]);
export type ReportTarget = z.infer<typeof ReportTargetSchema>;
const ArtifactSchema = z.object({ schemaVersion: z.literal(1), target: ReportTargetSchema, decision: DecisionSchema }).strict().superRefine((artifact, ctx) => {
  if (artifact.target.number !== artifact.decision.number || artifact.target.targetType !== artifact.decision.targetType) {
    ctx.addIssue({ code: "custom", path: ["decision"], message: "Decision does not match bound target" });
  }
});
export interface DecisionArtifact { schemaVersion: 1; target: ReportTarget; decision: Decision }
const MAX_ARTIFACT_BYTES = 64 * 1024;

export function validateDecisionArtifact(raw: unknown): DecisionArtifact {
  return ArtifactSchema.parse(raw) as DecisionArtifact;
}

export async function writeDecisionFile(decision: Decision, path: string, target: ReportTarget): Promise<void> {
  const validated = validateDecisionArtifact({ schemaVersion: 1, target, decision });
  const raw = JSON.stringify(validated, null, 2);
  if (Buffer.byteLength(raw, "utf8") > MAX_ARTIFACT_BYTES) throw new Error("Decision artifact exceeds size limit");
  await writeFile(path, raw, "utf-8");
}

/** Artifact contents are data only. Older, unbound artifacts are deliberately rejected. */
export async function readDecisionFile(path: string): Promise<DecisionArtifact> {
  const info = await lstat(path);
  if (!info.isFile() || info.size > MAX_ARTIFACT_BYTES) throw new Error("Invalid or oversized decision artifact");
  const raw = await readFile(path, "utf-8");
  if (Buffer.byteLength(raw, "utf8") > MAX_ARTIFACT_BYTES) throw new Error("Decision artifact exceeds size limit");
  return validateDecisionArtifact(JSON.parse(raw));
}

/** Never trust an artifact's claimed identity. Compare every field against the event-bound target. */
export function bindDecisionArtifact(artifact: DecisionArtifact, expected: ReportTarget): Decision {
  const validated = validateDecisionArtifact(artifact);
  const actual = validated.target;
  if (actual.targetType !== expected.targetType || actual.repository !== expected.repository || actual.repositoryId !== expected.repositoryId ||
    actual.number !== expected.number || actual.runId !== expected.runId || actual.runAttempt !== expected.runAttempt ||
    (actual.targetType === "pull_request" && expected.targetType === "pull_request" && (actual.headSha !== expected.headSha || actual.baseSha !== expected.baseSha))) {
    throw new Error("Decision artifact target does not match the trusted workflow event");
  }
  return validated.decision;
}
