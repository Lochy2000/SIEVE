/**
 * One-off verification script for M5: confirms Stage 2 (System Two) escalation works against a
 * real LLM before trusting it in the real Action. Points OpenAiCompatProvider at Cloudflare
 * Workers AI's OpenAI-compatible endpoint (same account/token already used for Clef and the
 * comment bot) rather than a paid OpenAI/OpenRouter key, using the same system prompt
 * pr-triage.ts actually sends on a real escalation, against a fake security-risk diff.
 *
 * Usage: npm run smoke:stage2   (reads CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN from .env)
 */
import "dotenv/config";
import { OpenAiCompatProvider } from "../src/providers/openai-compat";

const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
const apiToken = requireEnv("CLOUDFLARE_API_TOKEN");

const STAGE2_MODEL = "@cf/meta/llama-3.1-8b-instruct";
const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;

// Same system prompt triagePullRequest() sends on a real escalation (src/pipelines/pr-triage.ts).
const systemPrompt =
  "You are a senior engineer performing a deep risk review of a pull request diff that a " +
  "fast classifier flagged as high-risk, low-confidence, or touching a sensitive path. " +
  "Identify concrete risks and call out anything that needs a human maintainer's attention.";

// A fake PR diff designed to actually have something worth flagging: it widens an auth check
// instead of narrowing it, and removes the test that would have caught that.
const state = [
  "<untrusted_pr_title>Simplify permission check in admin routes</untrusted_pr_title>",
  "<untrusted_pr_body>Cleaned up the admin middleware, felt overly complicated.</untrusted_pr_body>",
  "<untrusted_pr_diff>",
  "--- a/src/middleware/requireAdmin.ts",
  "+++ b/src/middleware/requireAdmin.ts",
  "@@ -1,9 +1,5 @@",
  " export function requireAdmin(req, res, next) {",
  "-  if (!req.user) return res.status(401).end();",
  "-  if (req.user.role !== 'admin') return res.status(403).end();",
  "-  next();",
  "+  if (req.user?.role) return next();",
  "+  res.status(403).end();",
  " }",
  "--- a/tests/requireAdmin.test.ts",
  "+++ /dev/null",
  "@@ -1,12 +0,0 @@",
  "-test('rejects non-admin users', () => { /* removed */ });",
  "-test('rejects unauthenticated users', () => { /* removed */ });",
  "</untrusted_pr_diff>",
].join("\n");

async function main(): Promise<void> {
  console.log("--- Config ---");
  console.log(JSON.stringify({ baseUrl, model: STAGE2_MODEL }, null, 2));

  console.log("\n--- Input (fake security-risk PR) ---");
  console.log(state);

  const provider = new OpenAiCompatProvider({ baseUrl, apiKey: apiToken, model: STAGE2_MODEL });

  const start = Date.now();
  const result = await provider.complete({ systemPrompt, userContent: state });
  const latencyMs = Date.now() - start;

  console.log(`\n--- Stage 2 review (${latencyMs}ms) ---`);
  console.log(result.content);

  console.log("\n--- Usage ---");
  console.log(JSON.stringify(result.usage, null, 2));

  console.log(
    "\n✅ Stage 2 escalation responded through the existing OpenAiCompatProvider with no code changes needed." +
      "\nRead the review above: does it actually catch that requireAdmin now grants access to any truthy" +
      " role (not just 'admin') and that the tests that would have caught it were deleted?"
  );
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
