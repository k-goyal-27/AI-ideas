import type {
  Framework,
  FindingCategory,
  LighthouseMetrics,
  NormalizedPerformanceData,
  Opportunity,
  PerformanceFinding,
} from "@afi/shared-types";
import type { Analyzer } from "../core/analyzer.js";
import { severityForOpportunity } from "../scoring/severity.js";
import { formatBytes, formatMs } from "../utils/format.js";

/** Tool-estimated savings are less certain than direct measurements. */
const ESTIMATE_CONFIDENCE = 0.75;
const MAX_EVIDENCE_ITEMS = 5;

interface OpportunityRule {
  category: FindingCategory;
  title: (o: Opportunity) => string;
  impact: string;
  recommendation: string;
  fix?: (framework: Framework) => string | undefined;
}

const RULES: Record<string, OpportunityRule> = {
  "unused-javascript": {
    category: "javascript",
    title: (o) => `Unused JavaScript shipped on load${o.estimatedSavingsBytes ? ` (~${formatBytes(o.estimatedSavingsBytes)})` : ""}`,
    impact: "Unused JavaScript is still downloaded, parsed and compiled, which delays interactivity on slower devices and networks.",
    recommendation: "Code-split by route and by interaction, lazy-load components that are not needed for the first view, and check large third-party scripts for lighter alternatives or deferred loading.",
    fix: (fw) =>
      fw === "nextjs"
        ? `import dynamic from "next/dynamic";\nconst HeavyWidget = dynamic(() => import("@/components/HeavyWidget"), { loading: () => <Skeleton /> });`
        : `const HeavyWidget = React.lazy(() => import("./HeavyWidget"));`,
  },
  "render-blocking-resources": {
    category: "render-blocking",
    title: () => "Render-blocking resources delay the first paint",
    impact: "The browser cannot render anything until these stylesheets and synchronous scripts have downloaded and run.",
    recommendation: "Inline critical CSS, defer non-critical CSS, add `defer`/`async` to scripts that are not needed for the first render, and self-host or preconnect to critical third-party origins.",
    fix: (fw) =>
      fw === "nextjs"
        ? `import Script from "next/script";\n<Script src="https://example.com/widget.js" strategy="lazyOnload" />`
        : `<script src="/analytics.js" defer></script>`,
  },
  "uses-optimized-images": {
    category: "images",
    title: () => "Images could be compressed more efficiently",
    impact: "Oversized image bytes compete with critical resources for bandwidth, especially on mobile.",
    recommendation: "Re-encode images at an appropriate quality level, or serve them through an image CDN or the framework's image optimizer.",
  },
  "modern-image-formats": {
    category: "images",
    title: () => "Images are not served in modern formats",
    impact: "Legacy formats (JPEG/PNG) are usually much larger than AVIF/WebP at similar visual quality.",
    recommendation: "Serve AVIF or WebP with fallbacks, using <picture> or the framework's image component.",
    fix: (fw) =>
      fw === "nextjs"
        ? `// next.config.js\nmodule.exports = { images: { formats: ["image/avif", "image/webp"] } };`
        : `<picture>\n  <source srcset="/hero.avif" type="image/avif" />\n  <img src="/hero.jpg" alt="..." width="1200" height="600" />\n</picture>`,
  },
  "offscreen-images": {
    category: "images",
    title: () => "Offscreen images are loaded eagerly",
    impact: "Below-the-fold images are downloaded during the initial load, competing with critical resources.",
    recommendation: "Lazy-load images that are not visible in the initial viewport. Never lazy-load the LCP image.",
    fix: () => `<img src="/gallery-1.webp" loading="lazy" decoding="async" alt="..." />`,
  },
  "uses-responsive-images": {
    category: "images",
    title: () => "Images are larger than their displayed size",
    impact: "Devices download more pixels than they display, which wastes bandwidth and decode time.",
    recommendation: "Provide responsive sources with srcset/sizes, or use the framework's image component with an accurate `sizes` attribute.",
  },
};

// Lighthouse 13 insight audits that replace the classic audits above.
RULES["render-blocking-insight"] = RULES["render-blocking-resources"]!;
RULES["image-delivery-insight"] = {
  category: "images",
  title: (o) => `Images could be delivered more efficiently${o.estimatedSavingsBytes ? ` (~${formatBytes(o.estimatedSavingsBytes)})` : ""}`,
  impact: "Oversized or poorly encoded image bytes compete with critical resources for bandwidth, especially on mobile.",
  recommendation:
    "Serve images at the size they are displayed (accurate `sizes`/srcset), in AVIF or WebP, with sensible compression. Lazy-load images below the fold, but never the LCP image.",
  fix: (fw) =>
    fw === "nextjs"
      ? `import Image from "next/image";\n<Image src={src} alt="..." width={400} height={267} sizes="(max-width: 768px) 100vw, 400px" />`
      : `<img src="/card-400.webp" srcset="/card-400.webp 400w, /card-800.webp 800w" sizes="(max-width: 768px) 100vw, 400px" loading="lazy" alt="..." />`,
};

export class LighthouseOpportunitiesAnalyzer implements Analyzer {
  readonly id = "lighthouse-opportunities";
  readonly description = "Turns Lighthouse's load opportunities (unused JS, render-blocking resources, images) into evidence-backed findings.";
  readonly requires = ["lighthouse"] as const;

  analyze(data: NormalizedPerformanceData): PerformanceFinding[] {
    return data.lighthouse.flatMap((report) => {
      const opportunities = [report.unusedJavaScript, report.renderBlockingResources, ...report.imageOpportunities];
      return opportunities.flatMap((o) => (o ? this.toFinding(report, o, data.project.framework) : []));
    });
  }

  private toFinding(report: LighthouseMetrics, o: Opportunity, framework: Framework): PerformanceFinding[] {
    const rule = RULES[o.auditId];
    if (!rule || o.items.length === 0) return [];
    const decision = severityForOpportunity({ bytes: o.estimatedSavingsBytes, ms: o.estimatedSavingsMs });
    if (!decision) return [];

    const savingsText = [
      o.estimatedSavingsBytes !== undefined ? formatBytes(o.estimatedSavingsBytes) : null,
      o.estimatedSavingsMs !== undefined ? formatMs(o.estimatedSavingsMs) : null,
    ]
      .filter(Boolean)
      .join(", ");

    const evidence = [
      `Lighthouse audit "${o.auditId}" flagged ${o.items.length} resource(s)${savingsText ? `; Lighthouse-estimated savings: ${savingsText}` : ""}.`,
      ...o.items.slice(0, MAX_EVIDENCE_ITEMS).map((item) => {
        const parts = [
          item.wastedBytes !== undefined ? `${formatBytes(item.wastedBytes)} wasted` : null,
          item.totalBytes !== undefined ? `of ${formatBytes(item.totalBytes)}` : null,
          item.wastedMs !== undefined ? `${formatMs(item.wastedMs)} blocking` : null,
        ].filter(Boolean);
        return `${item.url}${parts.length ? ` — ${parts.join(" ")}` : ""}`;
      }),
    ];

    const topUrl = o.items[0]?.url;
    return [
      {
        id: `lh-${o.auditId}-${report.fileId}`,
        title: rule.title(o),
        category: rule.category,
        severity: decision.severity,
        confidence: ESTIMATE_CONFIDENCE,
        status: "confirmed",
        description: `${o.title}. Savings figures are Lighthouse's own estimates for this lab run, not guaranteed improvements.`,
        evidence,
        evidenceRefs: o.items.slice(0, MAX_EVIDENCE_ITEMS).map((item, i) => ({
          fileId: report.fileId,
          source: "lighthouse" as const,
          path: `audits.${o.auditId}.details.items[${i}]`,
          resource: item.url,
        })),
        impact: rule.impact,
        recommendation: rule.recommendation,
        suggestedFix: rule.fix?.(framework),
        sourceReference: topUrl,
        severityRationale: decision.rationale,
        dedupeKey: `opportunity:${o.auditId}:${report.url ?? report.fileId}:${report.formFactor ?? "unknown"}`,
        analyzerId: this.id,
      },
    ];
  }
}
