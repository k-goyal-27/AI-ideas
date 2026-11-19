import { describeHttpError, type LLMProvider, type LLMRequest, ProviderError } from "./provider.js";

export interface GeminiConfig {
  apiKey: string;
  model: string;
  timeoutMs: number;
  baseUrl?: string;
}

/** Google Gemini via the REST generateContent API. Uses fetch, with no SDK. */
export class GeminiProvider implements LLMProvider {
  readonly name = "gemini";
  readonly model: string;
  readonly isLocal = false;
  private readonly baseUrl: string;

  constructor(private readonly config: GeminiConfig) {
    this.model = config.model;
    this.baseUrl = (config.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
  }

  async generateJSON(request: LLMRequest): Promise<string> {
    const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        // The key goes in a header, not the URL, so it never appears in logs.
        headers: { "content-type": "application/json", "x-goog-api-key": this.config.apiKey },
        signal: AbortSignal.timeout(this.config.timeoutMs),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.system }] },
          contents: [{ role: "user", parts: [{ text: request.user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
        }),
      });
    } catch (err) {
      throw new ProviderError(`Could not reach Gemini: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new ProviderError(`Gemini request failed (${await describeHttpError(res)})`, res.status);

    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
    };
    if (json.promptFeedback?.blockReason) {
      throw new ProviderError(`Gemini blocked the request (${json.promptFeedback.blockReason}).`);
    }
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (!text) throw new ProviderError("Gemini returned an empty response.");
    return text;
  }
}
