import { z } from "zod";
import { FormFactorSchema } from "./common.js";

/*
 * Normalized, tool-independent metric models.
 * Every field that a report might not contain is optional: adapters must leave
 * it undefined rather than inventing or estimating a value.
 */

const ResourceItemSchema = z.object({
  url: z.string(),
  totalBytes: z.number().nonnegative().optional(),
  wastedBytes: z.number().nonnegative().optional(),
  wastedPercent: z.number().nonnegative().optional(),
  wastedMs: z.number().nonnegative().optional(),
});
export type ResourceItem = z.infer<typeof ResourceItemSchema>;

export const OpportunitySchema = z.object({
  auditId: z.string(),
  title: z.string(),
  /** Savings as estimated by the reporting tool itself (not by this platform). */
  estimatedSavingsBytes: z.number().nonnegative().optional(),
  estimatedSavingsMs: z.number().nonnegative().optional(),
  items: z.array(ResourceItemSchema),
});
export type Opportunity = z.infer<typeof OpportunitySchema>;

// ---------------------------------------------------------------- Lighthouse

export const LighthouseMetricsSchema = z.object({
  fileId: z.string(),
  lighthouseVersion: z.string(),
  url: z.string().optional(),
  fetchTime: z.string().optional(),
  formFactor: FormFactorSchema.optional(),
  /** 0-100. */
  performanceScore: z.number().min(0).max(100).optional(),
  lcpMs: z.number().nonnegative().optional(),
  cls: z.number().nonnegative().optional(),
  fcpMs: z.number().nonnegative().optional(),
  tbtMs: z.number().nonnegative().optional(),
  speedIndexMs: z.number().nonnegative().optional(),
  lcpElement: z
    .object({
      selector: z.string().optional(),
      nodeLabel: z.string().optional(),
      snippet: z.string().optional(),
    })
    .optional(),
  unusedJavaScript: OpportunitySchema.optional(),
  renderBlockingResources: OpportunitySchema.optional(),
  imageOpportunities: z.array(OpportunitySchema),
});
export type LighthouseMetrics = z.infer<typeof LighthouseMetricsSchema>;

// ---------------------------------------------------------------- Bundle (planned: Phase 2)

export const BundleModuleSchema = z.object({
  name: z.string(),
  size: z.number().nonnegative(),
  packageName: z.string().optional(),
  chunks: z.array(z.string()),
});

export const BundleMetricsSchema = z.object({
  fileId: z.string(),
  bundler: z.string(),
  totalSizeBytes: z.number().nonnegative().optional(),
  chunks: z.array(
    z.object({
      id: z.string(),
      names: z.array(z.string()),
      sizeBytes: z.number().nonnegative(),
      initial: z.boolean().optional(),
    }),
  ),
  largestModules: z.array(BundleModuleSchema),
  duplicatePackages: z.array(z.object({ packageName: z.string(), versions: z.array(z.string()) })),
});
export type BundleMetrics = z.infer<typeof BundleMetricsSchema>;

// ---------------------------------------------------------------- React Profiler (planned: Phase 2)

export const ReactProfilerMetricsSchema = z.object({
  fileId: z.string(),
  exportVersion: z.number().optional(),
  commitCount: z.number().int().nonnegative(),
  commits: z.array(
    z.object({
      index: z.number().int(),
      durationMs: z.number().nonnegative(),
      timestampMs: z.number().optional(),
    }),
  ),
  components: z.array(
    z.object({
      name: z.string(),
      renderCount: z.number().int().nonnegative().optional(),
      totalDurationMs: z.number().nonnegative().optional(),
      maxDurationMs: z.number().nonnegative().optional(),
      /** Only populated when the export recorded "why did this render". */
      renderReasons: z.array(z.string()).optional(),
    }),
  ),
});
export type ReactProfilerMetrics = z.infer<typeof ReactProfilerMetricsSchema>;

// ---------------------------------------------------------------- Network / HAR (planned: Phase 2)

export const NetworkRequestSchema = z.object({
  /** Already redacted: query strings and credentials removed. */
  url: z.string(),
  method: z.string(),
  status: z.number().int(),
  resourceType: z.string().optional(),
  totalMs: z.number().nonnegative().optional(),
  dnsMs: z.number().optional(),
  connectMs: z.number().optional(),
  waitMs: z.number().optional(),
  transferSizeBytes: z.number().optional(),
});

export const NetworkMetricsSchema = z.object({
  fileId: z.string(),
  requestCount: z.number().int().nonnegative(),
  totalTransferBytes: z.number().nonnegative().optional(),
  requests: z.array(NetworkRequestSchema),
  repeatedRequests: z.array(z.object({ method: z.string(), url: z.string(), count: z.number().int() })),
});
export type NetworkMetrics = z.infer<typeof NetworkMetricsSchema>;

// ---------------------------------------------------------------- Source code (planned: Phase 2)

export const SourcePatternSchema = z.object({
  ruleId: z.string(),
  file: z.string(),
  line: z.number().int().optional(),
  component: z.string().optional(),
  message: z.string(),
  snippet: z.string().optional(),
});

export const SourceCodeAnalysisSchema = z.object({
  fileId: z.string(),
  filesAnalyzed: z.number().int().nonnegative(),
  filesSkipped: z.number().int().nonnegative(),
  dependencies: z.record(z.string(), z.string()),
  patterns: z.array(SourcePatternSchema),
});
export type SourceCodeAnalysis = z.infer<typeof SourceCodeAnalysisSchema>;
