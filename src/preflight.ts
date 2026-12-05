import { minimatch } from "minimatch";
import type { SieveConfig } from "./config";

export interface PreflightInput {
  authorLogin: string;
  changedFilePaths: string[];
  diffLineCount: number;
}

export interface PreflightResult {
  isTrustedAuthor: boolean;
  touchesSensitivePath: boolean;
  isOversized: boolean;
  /** Hard-rule labels to apply regardless of what Stage 1/2 decide. */
  labels: string[];
}

export function runPreflight(input: PreflightInput, config: SieveConfig): PreflightResult {
  const isTrustedAuthor = config.preflight.trusted_authors.includes(input.authorLogin);

  const touchesSensitivePath = config.preflight.sensitive_paths.some((pattern) =>
    input.changedFilePaths.some((filePath) => minimatch(filePath, pattern))
  );

  const isOversized = input.diffLineCount > config.preflight.max_diff_lines;

  const labels: string[] = [];
  if (touchesSensitivePath) {
    labels.push(config.preflight.sensitive_label);
  }
  if (isOversized) {
    labels.push(config.preflight.oversized_label);
  }

  return { isTrustedAuthor, touchesSensitivePath, isOversized, labels };
}
