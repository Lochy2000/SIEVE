/**
 * One-off verification script for M8a: confirms the comment-bot model (Cloudflare's cheapest
 * text-generation model, routed through Workers AI's OpenAI-compatible endpoint) actually works
 * with our existing OpenAiCompatProvider and the same Cloudflare credentials already used for
 * Clef, before building the real comment-bot step on top of it.
 *
 * Usage: npm run smoke:bot   (reads CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN from .env)
 */
import "dotenv/config";
import { OpenAiCompatProvider } from "../src/providers/openai-compat";

const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
const apiToken = requireEnv("CLOUDFLARE_API_TOKEN");

const BOT_MODEL = "@cf/ibm-granite/granite-4.0-h-micro";
const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;

// A realistic Decision, shaped like the real one Sieve produced for PR #3.
const sampleDecision = {
  targetType: "pull_request",
  number: 3,
  labels: ["needs-tests"],
  classification: "trivial",
  escalated: false,
  confidence: {
    risk_level: 0.4973,
    is_low_effort: 0.7674,
    missing_tests: 0.8958,
  },
};

const systemPrompt =
  "You summarize an automated PR triage decision for a developer reading a GitHub comment. " +
  "Write 2-3 short, plain-English sentences. Mention the risk classification and any labels " +
  "that were applied, and why, based on the confidence scores. No preamble, no markdown headers.";

async function main(): Promise<void> {
  console.log("--- Config ---");
  console.log(JSON.stringify({ baseUrl, model: BOT_MODEL }, null, 2));

  console.log("\n--- Input decision ---");
  console.log(JSON.stringify(sampleDecision, null, 2));

  const provider = new OpenAiCompatProvider({ baseUrl, apiKey: apiToken, model: BOT_MODEL });

  const start = Date.now();
  const result = await provider.complete({
    systemPrompt,
    userContent: JSON.stringify(sampleDecision),
  });
  const latencyMs = Date.now() - start;

  console.log(`\n--- Bot output (${latencyMs}ms) ---`);
  console.log(result.content);

  console.log("\n--- Usage ---");
  console.log(JSON.stringify(result.usage, null, 2));

  console.log("\n✅ Comment-bot model responded through the existing OpenAiCompatProvider with no changes needed.");
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required env var ${name}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
  return value;
}

main().catch((error: unknown) => {
  console.error("\n❌ Request failed:");
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
