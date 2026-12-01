import { z } from "zod";
import { ProjectMetadataSchema, SeveritySchema, UploadedFileMetadataSchema } from "./common.js";
import {
  BundleMetricsSchema,
  LighthouseMetricsSchema,
  NetworkMetricsSchema,
  ReactProfilerMetricsSchema,
  SourceCodeAnalysisSchema,
} from "./metrics.js";
import { PerformanceAnalysisResultSchema } from "./findings.js";

/** Tool-independent data produced by every adapter and consumed by the analysis engine. */
export const NormalizedPerformanceDataSchema = z.object({
  project: ProjectMetadataSchema,
  files: z.array(UploadedFileMetadataSchema),
  lighthouse: z.array(LighthouseMetricsSchema),
  bundle: z.array(BundleMetricsSchema),
  reactProfiler: z.array(ReactProfilerMetricsSchema),
  network: z.array(NetworkMetricsSchema),
  sourceCode: z.array(SourceCodeAnalysisSchema),
});
export type NormalizedPerformanceData = z.infer<typeof NormalizedPerformanceDataSchema>;

/** The metric collections of NormalizedPerformanceData that analyzers can depend on. */
export type MetricCollectionKey = "lighthouse" | "bundle" | "reactProfiler" | "network" | "sourceCode";

export const AiStatusSchema = z.enum(["disabled", "not-requested", "completed", "failed"]);
export type AiStatus = z.infer<typeof AiStatusSchema>;

export const AiReportSectionSchema = z.object({
  status: AiStatusSchema,
  provider: z.string().optional(),
  model: z.string().optional(),
  isLocal: z.boolean().optional(),
  summary: z.string().optional(),
  /** Guardrail problems found in the AI response; the affected entries were discarded. */
  notices: z.array(z.string()).optional(),
  error: z.string().optional(),
});
export type AiReportSection = z.infer<typeof AiReportSectionSchema>;

export const OptimizationPlanItemSchema = z.object({
  rank: z.number().int().positive(),
  findingId: z.string(),
  title: z.string(),
  severity: SeveritySchema,
  rationale: z.string(),
  /** Whether the ordering rationale came from the deterministic rules or the AI. */
  rationaleSource: z.enum(["rules", "ai"]),
});
export type OptimizationPlanItem = z.infer<typeof OptimizationPlanItemSchema>;

/** A ready-made prompt the developer can open in their own AI tool, so no server-side provider is needed. */
export const AiHandoffSchema = z.object({
  /** Full prompt, for copying or downloading. */
  prompt: z.string(),
  /** A shorter version that fits in a `?q=` URL; absent when nothing fits. */
  compactPrompt: z.string().optional(),
});
export type AiHandoff = z.infer<typeof AiHandoffSchema>;

export const InvestigationReportSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  createdAt: z.string(),
  data: NormalizedPerformanceDataSchema,
  analysis: PerformanceAnalysisResultSchema,
  ai: AiReportSectionSchema,
  /** Present whenever there are findings to discuss. */
  handoff: AiHandoffSchema.optional(),
  optimizationPlan: z.array(OptimizationPlanItemSchema),
  disclaimers: z.array(z.string()),
});
export type InvestigationReport = z.infer<typeof InvestigationReportSchema>;
