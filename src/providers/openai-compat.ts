import type { SystemTwoProvider, SystemTwoRequest, SystemTwoResult } from "./types";

export interface OpenAiCompatConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface ChatCompletionResponse {
  choices: Array<{ message: { content: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class OpenAiCompatProvider implements SystemTwoProvider {
  readonly name = "openai-compat";

  constructor(private readonly config: OpenAiCompatConfig) {}

  async complete(request: SystemTwoRequest): Promise<SystemTwoResult> {
    const fetchImpl = this.config.fetchImpl ?? fetch;
    const response = await fetchImpl(`${this.config.baseUrl}/chat/completions`, {
      method: "POST",
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 30000),
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.config.model,
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userContent },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`System Two request failed (${response.status})`);
    }

    const payload = (await response.json()) as ChatCompletionResponse;
    const content = payload.choices[0]?.message.content ?? "";

    return {
      content,
      usage: {
        inputTokens: payload.usage?.prompt_tokens ?? 0,
        outputTokens: payload.usage?.completion_tokens ?? 0,
      },
    };
  }
}
