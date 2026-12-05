import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SieveConfig } from "../src/config";
import { runPreflight } from "../src/preflight";

function configWith(overrides: Partial<SieveConfig["preflight"]>): SieveConfig {
  return {
    ...DEFAULT_CONFIG,
    preflight: { ...DEFAULT_CONFIG.preflight, ...overrides },
  };
}

describe("runPreflight", () => {
  it("flags trusted authors from config", () => {
    const config = configWith({ trusted_authors: ["dependabot[bot]"] });
    const result = runPreflight({ authorLogin: "dependabot[bot]", changedFilePaths: [], diffLineCount: 1 }, config);
    expect(result.isTrustedAuthor).toBe(true);
  });

  it("does not flag an unlisted author as trusted", () => {
    const config = configWith({ trusted_authors: ["dependabot[bot]"] });
    const result = runPreflight({ authorLogin: "some-rando", changedFilePaths: [], diffLineCount: 1 }, config);
    expect(result.isTrustedAuthor).toBe(false);
  });

  it("matches sensitive glob paths and applies the sensitive label", () => {
    const config = configWith({ sensitive_paths: [".github/workflows/**"], sensitive_label: "needs-human-review" });
    const result = runPreflight(
      { authorLogin: "someone", changedFilePaths: [".github/workflows/ci.yml"], diffLineCount: 5 },
      config
    );
    expect(result.touchesSensitivePath).toBe(true);
    expect(result.labels).toContain("needs-human-review");
  });

  it("does not match unrelated paths against sensitive globs", () => {
    const config = configWith({ sensitive_paths: [".github/workflows/**"] });
    const result = runPreflight(
      { authorLogin: "someone", changedFilePaths: ["src/index.ts"], diffLineCount: 5 },
      config
    );
    expect(result.touchesSensitivePath).toBe(false);
  });

  it("flags oversized diffs past the configured line limit", () => {
    const config = configWith({ max_diff_lines: 100, oversized_label: "size: large" });
    const result = runPreflight({ authorLogin: "someone", changedFilePaths: [], diffLineCount: 101 }, config);
    expect(result.isOversized).toBe(true);
    expect(result.labels).toContain("size: large");
  });

  it("does not flag a diff exactly at the line limit", () => {
    const config = configWith({ max_diff_lines: 100 });
    const result = runPreflight({ authorLogin: "someone", changedFilePaths: [], diffLineCount: 100 }, config);
    expect(result.isOversized).toBe(false);
  });
});
