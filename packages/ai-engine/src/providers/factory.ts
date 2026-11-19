import { GeminiProvider } from "./gemini.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import type { LLMProvider } from "./provider.js";

export type ProviderConfig =
  | { kind: "none" }
  | { kind: "openai-compatible"; baseUrl: string; model: string; apiKey?: string; timeoutMs: number }
  | { kind: "gemini"; apiKey: string; model: string; timeoutMs: number };

/** Returns null when AI is disabled. */
export function createProvider(config: ProviderConfig): LLMProvider | null {
  switch (config.kind) {
    case "none":
      return null;
    case "openai-compatible":
      return new OpenAICompatibleProvider(config);
    case "gemini":
      return new GeminiProvider(config);
  }
}
