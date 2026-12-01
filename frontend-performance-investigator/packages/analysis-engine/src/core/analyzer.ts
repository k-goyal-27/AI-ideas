import type { MetricCollectionKey, NormalizedPerformanceData, PerformanceFinding } from "@afi/shared-types";

/**
 * A deterministic, rule-based analyzer. Analyzers never call an AI and never invent metrics:
 * every finding must cite evidence that exists in the normalized data.
 */
export interface Analyzer {
  readonly id: string;
  readonly description: string;
  /** Metric collections that must be non-empty for this analyzer to run. */
  readonly requires: readonly MetricCollectionKey[];
  analyze(data: NormalizedPerformanceData): PerformanceFinding[];
}
