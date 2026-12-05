import type { SystemOneProvider, SystemOneRequest, SystemOneResult } from "./types";
import { parseSystemOneResponse } from "./response-parser";

/** Shared between media inputs and the question schema. See ARCHITECTURE.md Stage 1. */
export const CLEF_FLASH_MAX_CONTEXT_TOKENS = 24_576;

export interface ClefConfig {
  accountId: string;
  apiToken: string;
  /** e.g. "clef-flash" (default, fast) or "clef" (27B, slower, used for harder Stage 1 calls) */
  model?: string;
  fetchImpl?: typeof fetch;
}

export class ClefProvider implements SystemOneProvider {
  readonly name = "cloudflare-clef";
  readonly maxContextTokens: number;

  private readonly accountId: string;
  private readonly apiToken: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: ClefConfig) {
    this.accountId = config.accountId;
    this.apiToken = config.apiToken;
    this.model = config.model ?? "clef-flash";
    this.fetchImpl = config.fetchImpl ?? fetch;
    // The larger 27B "clef" model's context window wasn't independently confirmed during
    // research, so this conservatively reuses clef-flash's documented limit for both.
    this.maxContextTokens = CLEF_FLASH_MAX_CONTEXT_TOKENS;
  }

  async evaluate(request: SystemOneRequest): Promise<SystemOneResult> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/ai/run/@cf/cloudflare/${this.model}`;

    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        state: request.state,
        questions: request.questions,
      }),
    });

    if (!response.ok) {
      throw new Error(`Clef request failed (${response.status}): ${await response.text()}`);
    }

    // Workers AI wraps every model response in this envelope, confirmed against a live call
    // on 2026-12-05; Jev does not use it, which is why this unwrapping lives here and not in
    // the shared response-parser.
    const payload = (await response.json()) as { result?: unknown; success?: boolean; errors?: unknown[] };
    if (payload.success === false || !payload.result) {
      throw new Error(`Clef request reported failure: ${JSON.stringify(payload.errors ?? payload)}`);
    }

    return parseSystemOneResponse(payload.result, request.questions);
  }
}
