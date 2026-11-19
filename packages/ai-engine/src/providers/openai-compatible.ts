import { describeHttpError, isLocalUrl, type LLMProvider, type LLMRequest, ProviderError } from "./provider.js";

export interface OpenAICompatibleConfig {
  /** e.g. http://localhost:11434/v1 (Ollama), https://api.groq.com/openai/v1, https://openrouter.ai/api/v1 */
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs: number;
  /** Label shown to users; defaults to "openai-compatible". */
  label?: string;
}

/** Any endpoint that implements the OpenAI Chat Completions API. Uses fetch, with no SDK. */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly name: string;
  readonly model: string;
  readonly isLocal: boolean;

  constructor(private readonly config: OpenAICompatibleConfig) {
    this.name = config.label ?? "openai-compatible";
    this.model = config.model;
    this.isLocal = isLocalUrl(config.baseUrl);
  }

  async generateJSON(request: LLMRequest): Promise<string> {
    const url = `${this.config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.config.apiKey) headers.authorization = `Bearer ${this.config.apiKey}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(this.config.timeoutMs),
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.user },
          ],
        }),
      });
    } catch (err) {
      throw new ProviderError(`Could not reach AI provider at ${new URL(url).origin}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new ProviderError(`AI provider request failed (${await describeHttpError(res)})`, res.status);

    const json = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new ProviderError("AI provider returned an empty response.");
    return content;
  }
}
