import type { SystemOneProvider, SystemOneRequest, SystemOneResult } from "./types";
import { parseSystemOneResponse } from "./response-parser";

export interface JevConfig {
  apiKey: string;
  /** e.g. "jev-latest" or a pinned version like "jev-1.14.0" */
  model?: string;
  fetchImpl?: typeof fetch;
}

export class JevProvider implements SystemOneProvider {
  readonly name = "typesafe-jev";
  // Not fixed by TypeSafe docs as a token count; bounded in practice by the preflight
  // max_diff_tokens_system1 setting rather than a hard provider-side limit.
  readonly maxContextTokens = Number.POSITIVE_INFINITY;

  private readonly apiKey: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: JevConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model ?? "jev-latest";
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async evaluate(request: SystemOneRequest): Promise<SystemOneResult> {
    const response = await this.fetchImpl("https://api.typesafe.ai/v1/systemone", {
      method: "POST",
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        state: request.state,
        questions: request.questions,
      }),
    });

    if (!response.ok) {
      throw new Error(`Jev request failed (${response.status})`);
    }

    return parseSystemOneResponse(await response.json(), request.questions);
  }
}
