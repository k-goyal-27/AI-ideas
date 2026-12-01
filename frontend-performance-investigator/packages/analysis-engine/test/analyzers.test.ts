import { describe, expect, it } from "vitest";
import { CoreWebVitalsAnalyzer, LighthouseOpportunitiesAnalyzer } from "../src/index.js";
import { dataWith } from "./helpers.js";

describe("CoreWebVitalsAnalyzer", () => {
  const analyzer = new CoreWebVitalsAnalyzer();

  it("creates findings only for metrics past the good threshold", () => {
    const findings = analyzer.analyze(dataWith([{ formFactor: "mobile", lcpMs: 5200, cls: 0.05, tbtMs: 1300, fcpMs: 1000 }]));
    expect(findings.map((f) => [f.id, f.severity])).toEqual([
      ["cwv-lcp-f0", "high"],
      ["cwv-tbt-f0", "critical"],
    ]);
  });

  it("never reports metrics that are missing from the data", () => {
    expect(analyzer.analyze(dataWith([{}]))).toEqual([]);
  });

  it("cites the source audit and the LCP element", () => {
    const [f] = analyzer.analyze(dataWith([{ lcpMs: 3000, lcpElement: { selector: "img.hero" } }]));
    expect(f!.evidenceRefs[0]).toMatchObject({ source: "lighthouse", path: "audits.largest-contentful-paint.numericValue" });
    expect(f!.evidence.join()).toContain("img.hero");
    expect(f!.status).toBe("confirmed");
  });

  it("tailors suggested fixes to the framework", () => {
    const [next] = analyzer.analyze(dataWith([{ lcpMs: 3000 }], "nextjs"));
    const [react] = analyzer.analyze(dataWith([{ lcpMs: 3000 }], "react"));
    expect(next!.suggestedFix).toContain("next/image");
    expect(react!.suggestedFix).not.toContain("next/image");
  });
});

describe("LighthouseOpportunitiesAnalyzer", () => {
  const analyzer = new LighthouseOpportunitiesAnalyzer();

  it("reports opportunities with items and meaningful savings", () => {
    const findings = analyzer.analyze(
      dataWith([
        {
          unusedJavaScript: { auditId: "unused-javascript", title: "Reduce unused JavaScript", estimatedSavingsBytes: 400_000, items: [{ url: "https://x/app.js", wastedBytes: 400_000 }] },
          renderBlockingResources: { auditId: "render-blocking-resources", title: "RB", estimatedSavingsMs: 20, items: [{ url: "https://x/a.css" }] },
          imageOpportunities: [{ auditId: "uses-optimized-images", title: "Images", estimatedSavingsBytes: 0, items: [] }],
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ id: "lh-unused-javascript-f0", severity: "medium", category: "javascript" });
    expect(findings[0]!.description).toMatch(/estimates/);
  });
});
