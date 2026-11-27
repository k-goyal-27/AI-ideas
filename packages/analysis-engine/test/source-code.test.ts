import type { LighthouseMetrics, SourceCodeAnalysis, SourceImage } from "@afi/shared-types";
import { describe, expect, it } from "vitest";
import { assetKey, createDefaultAnalysisEngine, matchLcpImage, SourceCodeAnalyzer } from "../src/index.js";
import { dataWith } from "./helpers.js";

const img = (over: Partial<SourceImage>): SourceImage => ({ file: "c/Hero.tsx", line: 5, tag: "Image", priority: false, inNextApp: true, runtime: "client", ...over });

function source(over: Partial<SourceCodeAnalysis> = {}): SourceCodeAnalysis {
  return {
    fileId: "src1",
    framework: "nextjs",
    filesAnalyzed: 1,
    filesSkipped: 0,
    parseErrors: [],
    dependencies: {},
    heavyImports: [],
    images: [],
    scripts: [],
    patterns: [],
    apiCalls: [],
    config: {},
    ...over,
  };
}

const lighthouse = (over: Partial<LighthouseMetrics> = {}): Partial<LighthouseMetrics> => ({
  lcpMs: 5200,
  formFactor: "mobile",
  lcpElement: { selector: "main > img.hero-image", nodeLabel: "Autumn banner", snippet: '<img class="hero-image" src="/_next/static/media/hero.4f2a.jpg" alt="Autumn banner">' },
  ...over,
});

describe("assetKey", () => {
  it.each([
    ["/_next/static/media/hero.4f2a.jpg", "hero.jpg"],
    ["../public/hero.jpg", "hero.jpg"],
    ["/_next/image?url=%2Fimages%2Fhero.jpg&w=1080&q=75", "hero.jpg"],
    ["https://cdn.x.com/a/banner-1a2b3c4d5e.webp?v=2", "banner.webp"],
    ["/api/image", undefined],
  ])("%s → %s", (input, expected) => expect(assetKey(input)).toBe(expected));
});

describe("matchLcpImage", () => {
  const lcp = lighthouse().lcpElement!;
  it("matches by file name first", () => expect(matchLcpImage(lcp, [img({ src: "../public/hero.jpg" }), img({ src: "/other.png" })])?.how).toMatch(/hero\.jpg/));
  it("falls back to alt text, then a unique class", () => {
    expect(matchLcpImage(lcp, [img({ alt: "Autumn banner" })])?.how).toMatch(/alt/);
    expect(matchLcpImage(lcp, [img({ className: "rounded hero-image" })])?.how).toMatch(/class/);
  });
  it("refuses ambiguous matches", () => {
    expect(matchLcpImage(lcp, [img({ alt: "Autumn banner" }), img({ alt: "Autumn banner", file: "x.tsx" })])).toBeUndefined();
  });
});

describe("SourceCodeAnalyzer", () => {
  const analyzer = new SourceCodeAnalyzer();

  it("confirms a lazy-loaded LCP image and links it to the code location", () => {
    const data = dataWith([lighthouse()], "nextjs");
    data.sourceCode.push(source({ images: [img({ src: "../public/hero.jpg", loading: "lazy" })] }));
    const [f] = analyzer.analyze(data);
    expect(f).toMatchObject({ status: "confirmed", severity: "high", sourceReference: "c/Hero.tsx:5", category: "images" });
    expect(f!.title).toContain("c/Hero.tsx:5");
    expect(f!.suggestedFix).toContain("priority");
  });

  it("says nothing about the LCP image when LCP is already good", () => {
    const data = dataWith([lighthouse({ lcpMs: 1500 })], "nextjs");
    data.sourceCode.push(source({ images: [img({ src: "../public/hero.jpg", loading: "lazy" })] }));
    expect(analyzer.analyze(data)).toEqual([]);
  });

  it("keeps static-only findings potential and capped at medium", () => {
    const data = dataWith([], "nextjs");
    data.sourceCode.push(
      source({
        heavyImports: [{ file: "a.tsx", line: 1, packageName: "moment", specifier: "moment", kind: "static", style: "default", runtime: "client", importerLoadedLazily: false }],
        patterns: [{ file: "b.tsx", line: 3, ruleId: "effect-no-deps-sets-state", message: "m" }],
      }),
    );
    const findings = analyzer.analyze(data);
    expect(findings.map((f) => [f.status, f.severity])).toEqual([
      ["potential", "medium"],
      ["potential", "medium"],
    ]);
  });

  it("skips heavy imports that are code-split, server-side, or narrow subpaths", () => {
    const base = { line: 1, kind: "static" as const, style: "default" as const, runtime: "client" as const, importerLoadedLazily: false };
    const data = dataWith([], "nextjs");
    data.sourceCode.push(
      source({
        heavyImports: [
          { ...base, file: "a.tsx", packageName: "recharts", specifier: "recharts", importerLoadedLazily: true },
          { ...base, file: "b.ts", packageName: "xlsx", specifier: "xlsx", runtime: "server" },
          { ...base, file: "c.tsx", packageName: "lodash", specifier: "lodash/debounce" },
          { ...base, file: "d.tsx", packageName: "jspdf", specifier: "jspdf", kind: "dynamic", style: "dynamic" },
        ],
      }),
    );
    expect(analyzer.analyze(data)).toEqual([]);
  });

  it("confirms a blocking third-party script when Lighthouse flags the same URL", () => {
    const data = dataWith(
      [{ renderBlockingResources: { auditId: "render-blocking-resources", title: "RB", estimatedSavingsMs: 600, items: [{ url: "https://cdn.chat.io/w.js?k=1", wastedMs: 600 }] } }],
      "nextjs",
    );
    data.sourceCode.push(source({ scripts: [{ file: "app/layout.tsx", line: 8, tag: "script", src: "https://cdn.chat.io/w.js", async: false, defer: false }] }));
    const [f] = analyzer.analyze(data);
    expect(f).toMatchObject({ status: "confirmed", severity: "medium", category: "render-blocking" });
    expect(f!.suggestedFix).toContain("next/script");
  });

  it("ranks the code-linked root cause above the metric it explains", () => {
    const data = dataWith([lighthouse()], "nextjs");
    data.sourceCode.push(source({ images: [img({ src: "../public/hero.jpg", loading: "lazy" })] }));
    const ids = createDefaultAnalysisEngine().run(data).findings.map((f) => f.id);
    expect(ids.indexOf("src-lcp-image-f0")).toBeLessThan(ids.indexOf("cwv-lcp-f0"));
  });
});

describe("client-fetch-in-effect with a HAR", () => {
  const effect = { file: "app/page.tsx", line: 15, component: "HomePage", ruleId: "client-fetch-in-effect", message: "Data is fetched in useEffect on the client." };
  const apiCall = { file: "app/page.tsx", line: 17, component: "HomePage", method: "GET", urlPattern: "/api/products", dynamic: false, inEffect: true, effectDeps: "empty" as const, runtime: "client" as const, relative: false, usedBy: [], viaQueryCache: false };
  const run = (url: string) => {
    const data = dataWith();
    data.sourceCode = [source({ patterns: [effect], apiCalls: [apiCall] })];
    data.network = [{
      fileId: "h", requestCount: 1, repeatedRequests: [],
      requests: [{ index: 4, url, method: "GET", status: 200, resourceType: "fetch", startedAtMs: 2100, totalMs: 380, isDocument: false, failed: false }],
    }];
    return new SourceCodeAnalyzer().analyze(data).find((f) => f.id.startsWith("src-client-fetch-in-effect"))!;
  };

  it("is confirmed when the recording contains the request", () => {
    const f = run("https://shop.test/api/products?[REDACTED]");
    expect(f.status).toBe("confirmed");
    expect(f.evidence.join(" ")).toContain("Measured in HAR: GET /api/products started 2.1 s into the page load and took 380 ms");
    expect(f.evidenceRefs).toContainEqual({ fileId: "h", source: "har", path: "log.entries[4]", resource: "https://shop.test/api/products?[REDACTED]" });
    expect(f.severity).toBe("medium");
  });

  it("stays potential when no recorded request matches", () => {
    expect(run("https://shop.test/api/other").status).toBe("potential");
  });
});

