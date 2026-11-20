import { SeveritySchema } from "@afi/shared-types";
import { z } from "zod";

/** LLMs often emit null for absent optional fields; treat null the same as undefined. */
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => (v && v.trim() ? v : undefined));

export const AiFindingOutputSchema = z.object({
  findingId: z.string(),
  explanation: z.string().min(1).max(2000),
  whyItMatters: z.string().min(1).max(1500),
  userImpact: z.string().min(1).max(1500),
  recommendation: z.string().min(1).max(2500),
  suggestedCode: optionalText(4000),
  severityOverride: z
    .object({
      severity: SeveritySchema,
      reason: z.string().min(10, "A severity override must include a documented reason."),
    })
    .nullish()
    .transform((v) => v ?? undefined),
});
export type AiFindingOutput = z.infer<typeof AiFindingOutputSchema>;

export const AiOutputSchema = z.object({
  summary: z.string().min(1).max(2000),
  findings: z.array(AiFindingOutputSchema),
  // Optional: some models omit it. Without it the plan falls back to the engine's rule order,
  // so a missing order must not discard otherwise valid explanations.
  priorityOrder: z
    .array(z.object({ findingId: z.string(), rationale: z.string().min(1).max(800) }))
    .nullish()
    .transform((v) => v ?? []),
});
export type AiOutput = z.infer<typeof AiOutputSchema>;

/** A JSON shape description embedded in the prompt (kept in sync with AiOutputSchema). */
export const AI_OUTPUT_SHAPE = `{
  "summary": string,                       // 2-4 sentences, overall assessment
  "findings": [{
    "findingId": string,                   // MUST be one of the provided finding ids
    "explanation": string,                 // plain-language explanation of the issue
    "whyItMatters": string,
    "userImpact": string,                  // qualitative; no invented numbers
    "recommendation": string,              // concrete next steps
    "suggestedCode": string | null,        // short illustrative snippet, or null
    "severityOverride": null | { "severity": "critical"|"high"|"medium"|"low", "reason": string }
  }],
  "priorityOrder": [{ "findingId": string, "rationale": string }]   // fix-first order
}`;
