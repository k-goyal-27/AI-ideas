import type { Framework, LighthouseMetrics, NormalizedPerformanceData, PerformanceFinding } from "@afi/shared-types";
import type { Analyzer } from "../core/analyzer.js";
import { type MetricKey, thresholdsFor } from "../rules/thresholds.js";
import { formatMetric, severityForMetric } from "../scoring/severity.js";

/** Lab measurements are reliable for the tested conditions but are not field (real-user) data. */
const LAB_CONFIDENCE = 0.9;

interface MetricGuidance {
  impact: string;
  recommendation: string;
  fix?: (framework: Framework) => string | undefined;
}

const GUIDANCE: Record<MetricKey, MetricGuidance> = {
  lcpMs: {
    impact: "Users wait longer before the main content appears, which raises bounce rates. LCP is a Core Web Vital used in Google's page experience signals.",
    recommendation: "Find out what delays the LCP element: server response time, render-blocking resources, a late resource discovery, or its own load time. Preload or prioritise the LCP resource, and do not lazy-load it.",
    fix: (fw) =>
      fw === "nextjs"
        ? `// Next.js: mark the above-the-fold hero image as high priority\nimport Image from "next/image";\n<Image src={hero} alt="..." priority sizes="100vw" />`
        : `<!-- Prioritise the LCP image and let the browser find it early -->\n<link rel="preload" as="image" href="/hero.avif" fetchpriority="high" />\n<img src="/hero.avif" fetchpriority="high" alt="..." />`,
  },
  cls: {
    impact: "Content moves while users read or tap, which causes mis-clicks and a poor perceived experience. CLS is a Core Web Vital.",
    recommendation: "Reserve space for images, embeds, ads and late-loading UI (set width/height or aspect-ratio), avoid inserting content above existing content, and use font-display strategies that limit layout shifts.",
    fix: () => `<!-- Explicit dimensions let the browser reserve space before the image loads -->\n<img src="/hero.webp" width="1200" height="600" style="height: auto" alt="..." />\n\n/* Reserve space for content that loads late */\n.ad-slot { min-height: 250px; }`,
  },
  fcpMs: {
    impact: "The screen stays blank longer, so users get no sign that the page is loading.",
    recommendation: "Reduce server response time, remove or defer render-blocking CSS/JS, and inline the critical CSS needed for the first paint.",
  },
  tbtMs: {
    impact: "The main thread is busy with long tasks, so taps and keypresses respond late. TBT is the lab proxy for INP.",
    recommendation: "Break up long tasks, reduce and defer JavaScript (code-split routes and heavy components), and move non-UI work off the main thread. Profile with the Performance panel to find the responsible scripts.",
    fix: (fw) =>
      fw === "nextjs"
        ? `// Load heavy, non-critical client components on demand\nimport dynamic from "next/dynamic";\nconst Chart = dynamic(() => import("./Chart"), { ssr: false });`
        : `// Load heavy, non-critical components on demand\nconst Chart = React.lazy(() => import("./Chart"));\n<Suspense fallback={<Spinner />}><Chart /></Suspense>`,
  },
  speedIndexMs: {
    impact: "Visible content fills in slowly during load, so the page feels sluggish.",
    recommendation: "Prioritise above-the-fold content: reduce render-blocking resources, lower main-thread work during load, and make sure critical fonts and images load early.",
  },
};

export class CoreWebVitalsAnalyzer implements Analyzer {
  readonly id = "core-web-vitals";
  readonly description = "Compares lab Core Web Vitals and loading metrics against published thresholds.";
  readonly requires = ["lighthouse"] as const;

  analyze(data: NormalizedPerformanceData): PerformanceFinding[] {
    return data.lighthouse.flatMap((report) => this.analyzeReport(report, data.project.framework));
  }

  private analyzeReport(report: LighthouseMetrics, framework: Framework): PerformanceFinding[] {
    const findings: PerformanceFinding[] = [];
    const runLabel = `Lighthouse ${report.lighthouseVersion}${report.formFactor ? `, ${report.formFactor}` : ""} lab run`;

    for (const t of thresholdsFor(report.formFactor)) {
      const value = report[t.key];
      if (value === undefined) continue; // Unavailable metrics are never estimated.
      const decision = severityForMetric(value, t);
      if (!decision) continue;

      const guidance = GUIDANCE[t.key];
      const evidence = [
        `${t.name} measured at ${formatMetric(value, t)} (${runLabel}).`,
        `Thresholds: good <= ${formatMetric(t.good, t)}, poor > ${formatMetric(t.poor, t)} (${t.source}).`,
      ];
      if (t.key === "lcpMs" && report.lcpElement) {
        const el = report.lcpElement.selector ?? report.lcpElement.nodeLabel;
        if (el) evidence.push(`LCP element: ${el}`);
      }

      findings.push({
        id: `cwv-${t.shortName.toLowerCase()}-${report.fileId}`,
        title: `${t.name} is ${decision.severity === "medium" ? "in the \"needs improvement\" range" : "poor"} (${formatMetric(value, t)})`,
        category: "core-web-vitals",
        severity: decision.severity,
        confidence: LAB_CONFIDENCE,
        status: "confirmed",
        description: `${t.shortName} is ${formatMetric(value, t)}${report.url ? ` on ${report.url}` : ""}, above the "good" threshold of ${formatMetric(t.good, t)}.`,
        evidence,
        evidenceRefs: [
          { fileId: report.fileId, source: "lighthouse", path: `audits.${t.auditId}.numericValue`, metric: t.shortName },
        ],
        impact: guidance.impact,
        recommendation: guidance.recommendation,
        suggestedFix: guidance.fix?.(framework),
        sourceReference: t.key === "lcpMs" ? report.lcpElement?.selector : undefined,
        severityRationale: decision.rationale,
        dedupeKey: `metric:${t.key}:${report.url ?? report.fileId}:${report.formFactor ?? "unknown"}`,
        analyzerId: this.id,
      });
    }
    return findings;
  }
}
