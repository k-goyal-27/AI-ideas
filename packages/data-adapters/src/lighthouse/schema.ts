import { z } from "zod";

/*
 * Deliberately permissive schema for the parts of a Lighthouse JSON report that we read.
 * Unknown fields pass through; only the structural assumptions we rely on are enforced.
 */

export const LhAuditSchema = z.looseObject({
  id: z.string().optional(),
  title: z.string().optional(),
  score: z.number().nullable().optional(),
  scoreDisplayMode: z.string().optional(),
  numericValue: z.number().optional(),
  numericUnit: z.string().optional(),
  details: z.unknown().optional(),
});
export type LhAudit = z.infer<typeof LhAuditSchema>;

export const LighthouseReportSchema = z.looseObject({
  lighthouseVersion: z.string(),
  requestedUrl: z.string().optional(),
  finalUrl: z.string().optional(),
  finalDisplayedUrl: z.string().optional(),
  fetchTime: z.string().optional(),
  runtimeError: z.looseObject({ code: z.string(), message: z.string().optional() }).optional(),
  configSettings: z.looseObject({ formFactor: z.string().optional() }).optional(),
  audits: z.record(z.string(), LhAuditSchema),
  categories: z.record(
    z.string(),
    z.looseObject({ id: z.string().optional(), score: z.number().nullable().optional() }),
  ),
  stackPacks: z.array(z.looseObject({ id: z.string(), title: z.string().optional() })).optional(),
});
export type LighthouseReport = z.infer<typeof LighthouseReportSchema>;

export const METRIC_AUDITS = {
  lcpMs: "largest-contentful-paint",
  cls: "cumulative-layout-shift",
  fcpMs: "first-contentful-paint",
  tbtMs: "total-blocking-time",
  speedIndexMs: "speed-index",
} as const;

export const IMAGE_OPPORTUNITY_AUDITS = [
  "uses-optimized-images",
  "modern-image-formats",
  "offscreen-images",
  "uses-responsive-images",
  // Lighthouse 13 merges the four audits above into one insight.
  "image-delivery-insight",
] as const;
