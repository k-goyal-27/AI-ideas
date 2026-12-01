import { createProvider, type LLMProvider } from "@afi/ai-engine";
import type { Env } from "../config/env.js";

/** Maps environment configuration to an LLM provider. Returns null when AI is disabled. */
export function providerFromEnv(env: Env): LLMProvider | null {
  switch (env.AI_PROVIDER) {
    case "none":
      return createProvider({ kind: "none" });
    case "openai-compatible":
      return createProvider({
        kind: "openai-compatible",
        baseUrl: env.AI_BASE_URL,
        model: env.AI_MODEL,
        apiKey: env.AI_API_KEY,
        timeoutMs: env.AI_TIMEOUT_MS,
      });
    case "gemini":
      return createProvider({
        kind: "gemini",
        apiKey: env.GEMINI_API_KEY ?? "",
        model: env.GEMINI_MODEL,
        timeoutMs: env.AI_TIMEOUT_MS,
      });
  }
}
