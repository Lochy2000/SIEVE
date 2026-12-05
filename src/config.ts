import { z } from "zod";
import { parse as parseYaml } from "yaml";

const SubsystemSchema = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string(),
});

const PreflightSchema = z
  .object({
    trusted_authors: z.array(z.string()).default([]),
    sensitive_paths: z.array(z.string()).default([]),
    max_diff_lines: z.number().int().positive().default(1200),
    oversized_label: z.string().default("size: large"),
    sensitive_label: z.string().default("needs-human-review"),
    max_diff_tokens_system1: z.number().int().positive().default(8000),
  })
  .default({});

const ThresholdsSchema = z
  .object({
    min_confidence: z.number().min(0).max(1).default(0.8),
    escalate_below_confidence: z.number().min(0).max(1).default(0.72),
  })
  .default({});

const IssuesConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    min_reproducibility_score: z.number().int().positive().default(3),
    needs_info_label: z.string().default("needs-repro"),
    needs_info_comment: z
      .string()
      .default(
        "Thanks for opening this issue! To help us investigate quickly, please reply with:\n" +
          "- **Version / Environment** (OS, runtime, and package version)\n" +
          "- **Minimal reproduction steps** or a code snippet\n" +
          "- **Full error logs / stack trace**"
      ),
  })
  .default({});

const PullRequestsConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    flag_low_effort: z.boolean().default(true),
    low_effort_label: z.string().default("needs-context"),
    flag_missing_tests: z.boolean().default(true),
    missing_tests_label: z.string().default("needs-tests"),
    escalate_risk_levels: z.array(z.string()).default(["architectural", "security"]),
  })
  .default({});

const EscalationConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    max_diff_tokens: z.number().int().positive().default(12000),
    post_review_comment: z.boolean().default(true),
    include_telemetry_footer: z.boolean().default(true),
  })
  .default({});

export const SieveConfigSchema = z.object({
  version: z.literal(1).default(1),
  subsystems: z.array(SubsystemSchema).default([]),
  preflight: PreflightSchema,
  thresholds: ThresholdsSchema,
  issues: IssuesConfigSchema,
  pull_requests: PullRequestsConfigSchema,
  escalation: EscalationConfigSchema,
});

export type SieveConfig = z.infer<typeof SieveConfigSchema>;

export const DEFAULT_CONFIG: SieveConfig = SieveConfigSchema.parse({});

/**
 * Narrow interface so config loading is testable without an Octokit instance.
 * The GitHub-backed implementation lives in src/github/context.ts and always
 * reads from the repository's default branch, never the PR head.
 */
export interface ConfigSource {
  fetchDefaultBranchFile(path: string): Promise<string | null>;
}

export async function loadConfig(source: ConfigSource, path: string): Promise<SieveConfig> {
  const raw = await source.fetchDefaultBranchFile(path);
  if (raw === null) {
    return DEFAULT_CONFIG;
  }
  const parsed = parseYaml(raw);
  return SieveConfigSchema.parse(parsed);
}
