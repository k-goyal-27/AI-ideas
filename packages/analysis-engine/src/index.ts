import { AnalysisEngine } from "./core/engine.js";
import { CoreWebVitalsAnalyzer } from "./analyzers/core-web-vitals.js";
import { LighthouseOpportunitiesAnalyzer } from "./analyzers/lighthouse-opportunities.js";
import { SourceCodeAnalyzer, assetKey, matchLcpImage } from "./analyzers/source-code.js";
import { NetworkAnalyzer } from "./analyzers/network.js";

export type { Analyzer } from "./core/analyzer.js";
export { AnalysisEngine } from "./core/engine.js";
export { dedupeFindings } from "./core/dedupe.js";
export * from "./scoring/severity.js";
export * from "./rules/thresholds.js";
export { formatBytes, formatMs } from "./utils/format.js";
export { CoreWebVitalsAnalyzer, LighthouseOpportunitiesAnalyzer, SourceCodeAnalyzer, NetworkAnalyzer, assetKey, matchLcpImage };
export { SOURCE_RULES } from "./rules/source-rules.js";

/** An engine with every built-in analyzer registered. */
export function createDefaultAnalysisEngine(): AnalysisEngine {
  return new AnalysisEngine().register(new CoreWebVitalsAnalyzer()).register(new LighthouseOpportunitiesAnalyzer())
    .register(new SourceCodeAnalyzer()).register(new NetworkAnalyzer());
}
