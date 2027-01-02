import type { SieveConfig } from "../config";
import type { Decision } from "../decision";
import type { SystemOneProvider, SystemOneQuestion, SystemTwoProvider } from "../providers/types";

export interface IssueContext {
  number: number;
  title: string;
  body: string;
}

const REPRODUCIBILITY_CRITERIA = [
  "No version/environment info, no repro steps, and no logs",
  "Vague description only, missing most of version/repro/logs",
  "Has version info or repro steps, but not both",
  "Has version info and repro steps, logs optional",
  "Fully reproducible: version, minimal repro steps, and logs/stack trace all present",
];

const URGENCY_CRITERIA = [
  "Cosmetic or very low impact, no workaround needed",
  "Minor inconvenience with an easy workaround",
  "Meaningful functionality broken, workaround exists",
  "Major functionality broken, no reasonable workaround",
  "Production-breaking regression or data-loss risk",
];

export function buildIssueSchema(config: SieveConfig): Record<string, SystemOneQuestion> {
  const questions: Record<string, SystemOneQuestion> = {
    issue_type: {
      type: "choice",
      instructions: "Classify the primary type of this issue.",
      criteria: {
        bug: "Reports unexpected or broken behavior in existing functionality",
        feature_request: "Requests new functionality that doesn't exist yet",
        question: "Asks how to use or configure something; not a bug report",
        docs: "Points out missing, unclear, or incorrect documentation",
      },
    },
    reproducibility: {
      type: "score",
      instructions: "Rate how reproducible this bug report is based on the detail provided.",
      criteria: REPRODUCIBILITY_CRITERIA,
    },
    urgency: {
      type: "score",
      instructions: "Rate how urgent this issue is if the reported behavior is accurate.",
      criteria: URGENCY_CRITERIA,
    },
  };

  if (config.subsystems.length > 0) {
    questions.subsystem = {
      type: "choice",
      instructions: "Which subsystem does this issue primarily concern?",
      criteria: Object.fromEntries(config.subsystems.map((s) => [s.name, s.description])),
    };
  }

  return questions;
}

export async function triageIssue(
  ctx: IssueContext,
  config: SieveConfig,
  system1: SystemOneProvider,
  system2?: SystemTwoProvider
): Promise<Decision> {
  if (!config.issues.enabled) {
    return emptyDecision(ctx.number, system1.name);
  }

  const questions = buildIssueSchema(config);
  const state = [
    `<untrusted_issue_title>${ctx.title}</untrusted_issue_title>`,
    `<untrusted_issue_body>${ctx.body}</untrusted_issue_body>`,
  ].join("\n");

  const start = Date.now();
  const result = await system1.evaluate({ state, questions });
  const latencyMs = Date.now() - start;

  const labels: string[] = [];
  const confidence: Record<string, number> = {};
  let commentBody: string | undefined;

  const issueType = result.answers.issue_type;
  if (issueType?.type === "choice") {
    confidence.issue_type = issueType.confidence;
    labels.push(issueType.choice);
  }

  const reproducibility = result.answers.reproducibility;
  if (reproducibility?.type === "score") {
    confidence.reproducibility = reproducibility.confidence;
    if (reproducibility.score < config.issues.min_reproducibility_score) {
      labels.push(config.issues.needs_info_label);
      commentBody = config.issues.needs_info_comment;
    }
  }

  const urgency = result.answers.urgency;
  if (urgency?.type === "score") {
    confidence.urgency = urgency.confidence;
  }

  const subsystem = result.answers.subsystem;
  if (subsystem?.type === "choice") {
    confidence.subsystem = subsystem.confidence;
    const match = config.subsystems.find((s) => s.name === subsystem.choice);
    if (match) labels.push(match.label);
  }

  const verifiedBug = issueType?.type === "choice" && issueType.choice === "bug";
  const highUrgencyVerifiedBug =
    verifiedBug &&
    urgency?.type === "score" &&
    urgency.score >= 4 &&
    reproducibility?.type === "score" &&
    reproducibility.score >= 3;

  const lowConfidence = Object.values(confidence).some((value) => value < config.thresholds.escalate_below_confidence);

  let escalated = false;
  if (system2 && config.escalation.enabled && (highUrgencyVerifiedBug || lowConfidence)) {
    escalated = true;
    const analysis = await system2.complete({
      systemPrompt:
        "You are a senior maintainer triaging a GitHub issue that a fast classifier flagged as " +
        "either urgent or ambiguous. Give a short root-cause hypothesis and a recommended next action.",
      userContent: state,
    });
    commentBody = [commentBody, "", "**Deeper review:**", analysis.content].filter(Boolean).join("\n").slice(0, 16000);
  }

  return {
    targetType: "issue",
    number: ctx.number,
    labels,
    commentBody,
    classification: issueType?.type === "choice" ? issueType.choice : undefined,
    escalated,
    confidence,
    telemetry: { provider: system1.name, model: system1.name, latencyMs },
  };
}

function emptyDecision(number: number, providerName: string): Decision {
  return {
    targetType: "issue",
    number,
    labels: [],
    escalated: false,
    confidence: {},
    telemetry: { provider: providerName, model: providerName, latencyMs: 0 },
  };
}
