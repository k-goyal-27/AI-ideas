import type { PerformanceFinding, Severity } from "@afi/shared-types";
import type { MetricThreshold } from "../rules/thresholds.js";
import { OPPORTUNITY_MEDIUM, OPPORTUNITY_MIN } from "../rules/thresholds.js";
import { formatBytes, formatCls, formatMs } from "../utils/format.js";

export type Rating = "good" | "needs-improvement" | "poor";

export function rateMetric(value: number, t: MetricThreshold): Rating {
  if (value <= t.good) return "good";
  if (value <= t.poor) return "needs-improvement";
  return "poor";
}

export function formatMetric(value: number, t: MetricThreshold): string {
  return t.unit === "ms" ? formatMs(value) : formatCls(value);
}

export interface SeverityDecision {
  severity: Severity;
  rationale: string;
}

/**
 * Rules for measured metrics:
 *   value > 2 x poor threshold -> critical
 *   value > poor threshold     -> high
 *   value > good threshold     -> medium
 *   otherwise                  -> no finding (null)
 */
export function severityForMetric(value: number, t: MetricThreshold): SeverityDecision | null {
  const fmt = (v: number) => formatMetric(v, t);
  if (value > t.poor * 2) {
    return { severity: "critical", rationale: `${t.shortName} ${fmt(value)} is more than 2x the "poor" threshold (${fmt(t.poor)}; ${t.source}).` };
  }
  if (value > t.poor) {
    return { severity: "high", rationale: `${t.shortName} ${fmt(value)} exceeds the "poor" threshold of ${fmt(t.poor)} (${t.source}).` };
  }
  if (value > t.good) {
    return { severity: "medium", rationale: `${t.shortName} ${fmt(value)} is between "good" (${fmt(t.good)}) and "poor" (${fmt(t.poor)}) (${t.source}).` };
  }
  return null;
}

/**
 * Rules for opportunities, based on the savings the reporting tool estimated:
 *   below OPPORTUNITY_MIN (10 KiB and 50 ms) -> not reported
 *   >= 100 KiB or >= 150 ms                  -> medium
 *   otherwise                                -> low
 * Opportunities are capped at medium because their savings are estimates, not measurements.
 */
export function severityForOpportunity(savings: { bytes?: number; ms?: number }): SeverityDecision | null {
  const bytes = savings.bytes ?? 0;
  const ms = savings.ms ?? 0;
  const parts = [bytes > 0 ? formatBytes(bytes) : null, ms > 0 ? formatMs(ms) : null].filter(Boolean).join(" / ");
  if (bytes < OPPORTUNITY_MIN.bytes && ms < OPPORTUNITY_MIN.ms) return null;
  if (bytes >= OPPORTUNITY_MEDIUM.bytes || ms >= OPPORTUNITY_MEDIUM.ms) {
    return { severity: "medium", rationale: `Estimated savings (${parts}) meet the medium rule (>= ${formatBytes(OPPORTUNITY_MEDIUM.bytes)} or >= ${formatMs(OPPORTUNITY_MEDIUM.ms)}). Opportunities are capped at medium because savings are tool estimates.` };
  }
  return { severity: "low", rationale: `Estimated savings (${parts}) are below the medium rule (${formatBytes(OPPORTUNITY_MEDIUM.bytes)} / ${formatMs(OPPORTUNITY_MEDIUM.ms)}).` };
}

export const SEVERITY_WEIGHT: Record<Severity, number> = { critical: 100, high: 70, medium: 40, low: 15 };

/**
 * Rule-based priority: severity weight × confidence; potential issues are discounted (× 0.6), and
 * confirmed findings that point at a specific source location get a small boost (× 1.15) because
 * they are directly actionable (they rank just above the metric finding they explain).
 */
export function priorityScore(f: Pick<PerformanceFinding, "severity" | "confidence" | "status"> & { evidenceRefs?: PerformanceFinding["evidenceRefs"] }): number {
  const linkedToCode = f.status === "confirmed" && (f.evidenceRefs ?? []).some((r) => r.source === "source-code");
  return SEVERITY_WEIGHT[f.severity] * f.confidence * (f.status === "confirmed" ? 1 : 0.6) * (linkedToCode ? 1.15 : 1);
}

export function compareFindings(a: PerformanceFinding, b: PerformanceFinding): number {
  return priorityScore(b) - priorityScore(a) || a.id.localeCompare(b.id);
}
