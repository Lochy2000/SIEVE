/**
 * One-off verification script: calls the real Clef-flash endpoint once and prints both the raw
 * response and the result of parsing it through our ClefProvider, so we can confirm (or correct)
 * the response shape assumed in src/providers/response-parser.ts before building on top of it.
 *
 * Usage: npm run smoke:clef   (reads CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN from .env.local)
 */
import "dotenv/config";
import { ClefProvider } from "../src/providers/clef";
import type { SystemOneQuestion } from "../src/providers/types";

const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
const apiToken = requireEnv("CLOUDFLARE_API_TOKEN");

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
    criteria: [
      "No version/environment info, no repro steps, and no logs",
      "Vague description only, missing most of version/repro/logs",
      "Has version info or repro steps, but not both",
      "Has version info and repro steps, logs optional",
      "Fully reproducible: version, minimal repro steps, and logs/stack trace all present",
    ],
  },
  is_low_effort: {
    type: "noul",
    instructions: "Is this a low-effort or spammy submission?",
  },
};

const state =
  "<untrusted_issue_title>App crashes on launch</untrusted_issue_title>\n" +
  "<untrusted_issue_body>Running v2.3.1 on macOS 15. Steps: open app, click Settings, crash. " +
  "Stack trace attached below.\n[stack trace omitted]</untrusted_issue_body>";

async function main(): Promise<void> {
  console.log("--- Raw request ---");
  const rawRequestBody = { model: "clef-flash", state, questions };
  console.log(JSON.stringify(rawRequestBody, null, 2));

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/cloudflare/clef-flash`;
  const rawResponse = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(rawRequestBody),
  });

  const rawText = await rawResponse.text();
  console.log(`\n--- Raw response (HTTP ${rawResponse.status}) ---`);
  console.log(rawText);

  if (!rawResponse.ok) {
    console.error("\nRequest failed - check account ID / token / Workers AI permission before debugging parsing.");
    process.exitCode = 1;
    return;
  }

  console.log("\n--- Parsed through ClefProvider ---");
  try {
    const provider = new ClefProvider({ accountId, apiToken });
    const result = await provider.evaluate({ state, questions });
    console.log(JSON.stringify(result, null, 2));
    console.log("\n✅ Our response-parser assumptions match the live API.");
  } catch (error) {
    console.error("\n❌ Parsing failed - the raw response above does not match response-parser.ts's assumed shape:");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required env var ${name}. Copy .env.example to .env.local and fill it in.`);
    process.exit(1);
  }
  return value;
}

main();
