import type { AiEnrichment, NormalizedPerformanceData, PerformanceFinding } from "@afi/shared-types";
import type { LLMProvider } from "../providers/provider.js";
import { buildPromptPayload, buildUserPrompt, SYSTEM_PROMPT } from "../prompts/recommendation.js";
import { sanitizeForPrompt } from "./sanitize.js";
import { type ValidationOutcome, validateAiOutput } from "./validate.js";

export interface RecommendationResult {
  status: "completed" | "failed";
  provider: string;
  model: string;
  isLocal: boolean;
  summary?: string;
  enrichments: Map<string, AiEnrichment>;
  priorityOrder: { findingId: string; rationale: string }[];
  /** Guardrail problems that remained after the retry (the affected entries were dropped). */
  notices: string[];
  error?: string;
}

const MAX_ATTEMPTS = 2;

/**
 * Asks the provider for explanations of the engine's findings, validates them, and retries
 * once with the validation problems as feedback. It never throws for provider or validation
 * errors: the caller always gets a result, with status "failed" when nothing usable came back.
 */
export async function generateRecommendations(
  provider: LLMProvider,
  data: NormalizedPerformanceData,
  findings: PerformanceFinding[],
): Promise<RecommendationResult> {
  const base = { provider: provider.name, model: provider.model, isLocal: provider.isLocal };
  if (findings.length === 0) {
    return { ...base, status: "completed", enrichments: new Map(), priorityOrder: [], notices: [], summary: undefined };
  }

  const input = { data, findings };
  const payload = sanitizeForPrompt(buildPromptPayload(input));
  let best: ValidationOutcome | undefined;
  let feedback: string[] | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let raw: string;
    try {
      raw = await provider.generateJSON({ system: SYSTEM_PROMPT, user: buildUserPrompt(input, feedback) });
    } catch (err) {
      if (best && !best.fatal) break; // keep the usable earlier attempt
      return { ...base, status: "failed", enrichments: new Map(), priorityOrder: [], notices: [], error: errorMessage(err) };
    }
    const outcome = validateAiOutput(raw, findings, payload);
    if (!best || isBetter(outcome, best)) best = outcome;
    if (!outcome.fatal && outcome.problems.length === 0) break;
    feedback = outcome.problems;
  }

  if (!best || best.fatal || !best.output) {
    return {
      ...base,
      status: "failed",
      enrichments: new Map(),
      priorityOrder: [],
      notices: best?.problems ?? [],
      error: "The AI response did not pass validation after a retry. Showing rule-based results only.",
    };
  }

  const enrichments = new Map<string, AiEnrichment>(
    best.output.findings.map((f) => [
      f.findingId,
      {
        explanation: f.explanation,
        whyItMatters: f.whyItMatters,
        userImpact: f.userImpact,
        recommendation: f.recommendation,
        suggestedCode: f.suggestedCode,
        severityOverride: f.severityOverride,
      },
    ]),
  );

  return {
    ...base,
    status: "completed",
    summary: best.output.summary || undefined,
    enrichments,
    priorityOrder: best.output.priorityOrder,
    notices: best.problems,
  };
}

function isBetter(a: ValidationOutcome, b: ValidationOutcome): boolean {
  if (a.fatal !== b.fatal) return !a.fatal;
  return (a.output?.findings.length ?? 0) >= (b.output?.findings.length ?? 0) && a.problems.length <= b.problems.length;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
