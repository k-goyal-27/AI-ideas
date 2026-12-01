import { z } from "zod";
import { EvidenceRefSchema, SeveritySchema } from "./common.js";

export const FindingCategorySchema = z.enum([
  "core-web-vitals",
  "javascript",
  "images",
  "render-blocking",
  "bundle",
  "rendering",
  "network",
  "source-code",
]);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

/** AI-generated explanation attached to an engine finding. Never changes the evidence. */
export const AiEnrichmentSchema = z.object({
  explanation: z.string(),
  whyItMatters: z.string(),
  userImpact: z.string(),
  recommendation: z.string(),
  suggestedCode: z.string().optional(),
  severityOverride: z
    .object({ severity: SeveritySchema, reason: z.string().min(10) })
    .optional(),
});
export type AiEnrichment = z.infer<typeof AiEnrichmentSchema>;

export const PerformanceFindingSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: FindingCategorySchema,
  severity: SeveritySchema,
  /** 0-1: how strongly the evidence supports the finding. */
  confidence: z.number().min(0).max(1),
  /**
   * confirmed - measured evidence shows the problem
   * potential - a possible optimization opportunity that has not been verified at runtime
   */
  status: z.enum(["confirmed", "potential"]),
  description: z.string(),
  evidence: z.array(z.string()).min(1),
  evidenceRefs: z.array(EvidenceRefSchema).min(1),
  impact: z.string(),
  recommendation: z.string(),
  suggestedFix: z.string().optional(),
  sourceReference: z.string().optional(),
  /** The deterministic rule that produced `severity`. */
  severityRationale: z.string(),
  /** Findings sharing a key describe the same underlying issue and are merged. */
  dedupeKey: z.string(),
  analyzerId: z.string(),
  ai: AiEnrichmentSchema.optional(),
});
export type PerformanceFinding = z.infer<typeof PerformanceFindingSchema>;

export const PerformanceAnalysisResultSchema = z.object({
  findings: z.array(PerformanceFindingSchema),
  analyzersRun: z.array(z.string()),
  analyzersSkipped: z.array(z.object({ id: z.string(), reason: z.string() })),
  severityCounts: z.object({
    critical: z.number().int(),
    high: z.number().int(),
    medium: z.number().int(),
    low: z.number().int(),
  }),
});
export type PerformanceAnalysisResult = z.infer<typeof PerformanceAnalysisResultSchema>;
