import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, loadConfig, SieveConfigSchema, type ConfigSource } from "../src/config";

describe("DEFAULT_CONFIG", () => {
  it("matches the documented defaults from CONFIGURATION.md", () => {
    expect(DEFAULT_CONFIG.thresholds.min_confidence).toBe(0.8);
    expect(DEFAULT_CONFIG.thresholds.escalate_below_confidence).toBe(0.72);
    expect(DEFAULT_CONFIG.preflight.max_diff_lines).toBe(1200);
    expect(DEFAULT_CONFIG.issues.min_reproducibility_score).toBe(3);
    expect(DEFAULT_CONFIG.pull_requests.escalate_risk_levels).toEqual(["architectural", "security"]);
    expect(DEFAULT_CONFIG.escalation.max_diff_tokens).toBe(12000);
    expect(DEFAULT_CONFIG.comment_bot.enabled).toBe(true);
    expect(DEFAULT_CONFIG.comment_bot.model).toBe("@cf/ibm-granite/granite-4.0-h-micro");
  });
});

describe("loadConfig", () => {
  it("returns the default config when no sieve.yml exists on the default branch", async () => {
    const source: ConfigSource = { fetchDefaultBranchFile: async () => null };
    const config = await loadConfig(source, ".github/sieve.yml");
    expect(config).toEqual(DEFAULT_CONFIG);
  });

  it("parses and validates a real sieve.yml document, filling in omitted fields with defaults", async () => {
    const yaml = `
version: 1
subsystems:
  - name: api
    label: "area: api"
    description: "REST endpoints"
preflight:
  trusted_authors: ["dependabot[bot]"]
  max_diff_lines: 500
`;
    const source: ConfigSource = { fetchDefaultBranchFile: async () => yaml };
    const config = await loadConfig(source, ".github/sieve.yml");

    expect(config.subsystems).toEqual([{ name: "api", label: "area: api", description: "REST endpoints" }]);
    expect(config.preflight.trusted_authors).toEqual(["dependabot[bot]"]);
    expect(config.preflight.max_diff_lines).toBe(500);
    // Omitted fields still get their documented defaults.
    expect(config.preflight.sensitive_label).toBe("needs-human-review");
    expect(config.thresholds.min_confidence).toBe(0.8);
  });

  it("rejects a config document with an invalid field type", async () => {
    const yaml = `preflight:\n  max_diff_lines: "not-a-number"\n`;
    const source: ConfigSource = { fetchDefaultBranchFile: async () => yaml };
    await expect(loadConfig(source, ".github/sieve.yml")).rejects.toThrow();
  });
});

describe("SieveConfigSchema", () => {
  it("rejects a version other than 1", () => {
    expect(() => SieveConfigSchema.parse({ version: 2 })).toThrow();
  });
});
