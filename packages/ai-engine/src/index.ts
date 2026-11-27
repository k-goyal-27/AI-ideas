export * from "./providers/provider.js";
export { OpenAICompatibleProvider, type OpenAICompatibleConfig } from "./providers/openai-compatible.js";
export { GeminiProvider, type GeminiConfig } from "./providers/gemini.js";
export { createProvider, type ProviderConfig } from "./providers/factory.js";
export { AiOutputSchema, type AiOutput } from "./schemas/ai-output.js";
export { SYSTEM_PROMPT, PROMPT_VERSION, buildPromptPayload, buildUserPrompt } from "./prompts/recommendation.js";
export { validateAiOutput, findUntraceableQuantities, collectAllowedNumbers } from "./services/validate.js";
export { generateRecommendations, type RecommendationResult } from "./services/recommend.js";
export { buildHandoffPrompt, buildCompactHandoffPrompt, isCodeLinked, HANDOFF_PROMPT_VERSION, HANDOFF_URL_BUDGET } from "./prompts/handoff.js";
