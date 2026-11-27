import {
  type NormalizedPerformanceData,
  type PerformanceAnalysisResult,
  type PerformanceFinding,
  PerformanceFindingSchema,
} from "@afi/shared-types";
import type { Analyzer } from "./analyzer.js";
import { dedupeFindings } from "./dedupe.js";
import { compareFindings } from "../scoring/severity.js";
import { markOwnApiHosts } from "../rules/api-match.js";

/**
 * Runs every registered analyzer whose required data is present. The engine knows nothing
 * about specific report formats; new analyzers are added through `register` alone.
 */
export class AnalysisEngine {
  private readonly analyzers: Analyzer[] = [];

  register(analyzer: Analyzer): this {
    if (this.analyzers.some((a) => a.id === analyzer.id)) {
      throw new Error(`Analyzer "${analyzer.id}" is already registered.`);
    }
    this.analyzers.push(analyzer);
    return this;
  }

  list(): readonly Analyzer[] {
    return this.analyzers;
  }

  run(data: NormalizedPerformanceData): PerformanceAnalysisResult {
    const analyzersRun: string[] = [];
    const analyzersSkipped: PerformanceAnalysisResult["analyzersSkipped"] = [];
    const raw: PerformanceFinding[] = [];

    // Cross-source correlation that changes how requests are classified, before any analyzer runs:
    // a HAR host whose paths match API calls in the uploaded source is the app's own API.
    if (data.network.length && data.sourceCode.length) markOwnApiHosts(data.network, data.sourceCode);

    for (const analyzer of this.analyzers) {
      const missing = analyzer.requires.filter((key) => data[key].length === 0);
      if (missing.length > 0) {
        analyzersSkipped.push({ id: analyzer.id, reason: `No ${missing.join(", ")} data uploaded.` });
        continue;
      }
      try {
        for (const finding of analyzer.analyze(data)) {
          // Analyzer output is validated so a buggy analyzer cannot emit evidence-free findings.
          raw.push(PerformanceFindingSchema.parse(finding));
        }
        analyzersRun.push(analyzer.id);
      } catch (err) {
        analyzersSkipped.push({
          id: analyzer.id,
          reason: `Analyzer failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    const findings = dedupeFindings(raw).sort(compareFindings);
    const severityCounts = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of findings) severityCounts[f.severity] += 1;

    return { findings, analyzersRun, analyzersSkipped, severityCounts };
  }
}
