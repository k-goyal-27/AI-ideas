import type { LighthouseMetrics, NormalizedPerformanceData } from "@afi/shared-types";

export function dataWith(lighthouse: Partial<LighthouseMetrics>[] = [], framework: NormalizedPerformanceData["project"]["framework"] = "react"): NormalizedPerformanceData {
  return {
    project: { framework, toolVersions: {} },
    files: [],
    lighthouse: lighthouse.map((l, i) => ({ fileId: `f${i}`, lighthouseVersion: "12.0.0", imageOpportunities: [], ...l })),
    bundle: [],
    reactProfiler: [],
    network: [],
    sourceCode: [],
  };
}
