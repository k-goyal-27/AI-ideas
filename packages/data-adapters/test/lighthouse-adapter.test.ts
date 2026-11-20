import { describe, expect, it } from "vitest";
import { LighthouseAdapter } from "../src/index.js";
import { fixture, jsonFile } from "./helpers.js";

const adapter = new LighthouseAdapter();

describe("LighthouseAdapter.canHandle", () => {
  it("recognises a Lighthouse report", () => {
    expect(adapter.canHandle(fixture("lighthouse/simulated-lighthouse-12-mobile.json"))).toBe(true);
  });
  it("rejects HAR, webpack stats and non-JSON files", () => {
    expect(adapter.canHandle(fixture("har/simulated-minimal.har"))).toBe(false);
    expect(adapter.canHandle(fixture("bundle/simulated-webpack-stats.json"))).toBe(false);
    expect(adapter.canHandle({ id: "x", name: "a.json", size: 3, buffer: new TextEncoder().encode("{x") })).toBe(false);
  });
});

describe("LighthouseAdapter.validate", () => {
  it("accepts a valid report and warns that the fixture is simulated", () => {
    const result = adapter.validate(fixture("lighthouse/simulated-lighthouse-12-mobile.json"));
    expect(result.valid).toBe(true);
    expect(result.warnings.some((w) => w.includes("simulated"))).toBe(true);
  });
  it("rejects a report without the performance category", () => {
    const result = adapter.validate(fixture("lighthouse/invalid-no-performance-category.json"));
    expect(result.valid).toBe(false);
    expect(result.errors.join()).toMatch(/Performance category/);
  });
  it("rejects a report with a runtime error", () => {
    const result = adapter.validate(fixture("lighthouse/invalid-runtime-error.json"));
    expect(result.valid).toBe(false);
    expect(result.errors.join()).toMatch(/NO_FCP/);
  });
  it("rejects structurally invalid reports", () => {
    const result = adapter.validate(jsonFile("lh.json", { lighthouseVersion: "12", audits: [], categories: {} }));
    expect(result.valid).toBe(false);
  });
  it("warns about missing metric audits and old versions", () => {
    const result = adapter.validate(fixture("lighthouse/simulated-lighthouse-10-partial.json"));
    expect(result.valid).toBe(true);
    expect(result.warnings.join()).toMatch(/cumulative-layout-shift/);
  });
});

describe("LighthouseAdapter.parse", () => {
  it("normalizes metrics, opportunities and metadata", async () => {
    const out = await adapter.parse(fixture("lighthouse/simulated-lighthouse-12-mobile.json"));
    const lh = out.lighthouse![0]!;
    expect(lh).toMatchObject({
      fileId: "file-1",
      lighthouseVersion: "12.2.1",
      formFactor: "mobile",
      performanceScore: 38,
      lcpMs: 5210.3,
      cls: 0.182,
      fcpMs: 2840.6,
      tbtMs: 1340,
      speedIndexMs: 6120.8,
    });
    expect(lh.lcpElement?.selector).toBe("main > section.hero > img.hero-image");
    expect(lh.unusedJavaScript?.items).toHaveLength(3);
    expect(lh.unusedJavaScript?.estimatedSavingsBytes).toBe(421888);
    expect(lh.renderBlockingResources?.estimatedSavingsMs).toBe(780);
    // notApplicable audits are omitted; passing audits with no items are kept with empty items
    expect(lh.imageOpportunities.map((o) => o.auditId)).toEqual(["uses-optimized-images", "modern-image-formats", "offscreen-images"]);
    expect(out.project).toMatchObject({ framework: "nextjs", formFactor: "mobile", name: "shop.example.com" });
  });

  it("redacts query strings (including tokens) from URLs", async () => {
    const out = await adapter.parse(fixture("lighthouse/simulated-lighthouse-12-mobile.json"));
    const lh = out.lighthouse![0]!;
    expect(lh.url).toBe("https://shop.example.com/products?[REDACTED]");
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain("token=abc123");
    expect(serialized).not.toContain("pk_live_");
  });

  it("leaves unavailable metrics undefined instead of inventing them", async () => {
    const out = await adapter.parse(fixture("lighthouse/simulated-lighthouse-10-partial.json"));
    const lh = out.lighthouse![0]!;
    expect(lh.lcpMs).toBe(4400);
    expect(lh.cls).toBeUndefined();
    expect(lh.tbtMs).toBeUndefined(); // the audit errored
    expect(lh.performanceScore).toBe(55);
    expect(lh.lcpElement?.selector).toBe("h1.title"); // v10 LCP element format
    expect(out.project?.framework).toBe("unknown");
  });
});

describe("Lighthouse 13 insight audits", () => {
  // Shape copied from a real Lighthouse 13.5 report (values shortened).
  const lh13 = (scriptUrl: string) => ({
    lighthouseVersion: "13.5.0",
    finalDisplayedUrl: "http://localhost:3000/",
    configSettings: { formFactor: "mobile" },
    categories: { performance: { score: 0.4 } },
    audits: {
      "largest-contentful-paint": { numericValue: 5000, scoreDisplayMode: "numeric" },
      "lcp-discovery-insight": {
        details: {
          type: "list",
          items: [
            { type: "checklist", items: { eagerlyLoaded: { label: "LCP resources should not use loading=lazy", value: false } } },
            { type: "node", selector: "div.hero > img.banner", nodeLabel: "Summer sale", snippet: '<img alt="Summer sale" src="/_next/image?url=%2Fhero.png">' },
          ],
        },
      },
      "render-blocking-insight": {
        metricSavings: { FCP: 900, LCP: 0 },
        details: { type: "table", items: [{ url: "http://localhost:3000/_next/static/css/app/layout.css", totalBytes: 5930, wastedMs: 157 }] },
      },
      "image-delivery-insight": {
        metricSavings: { LCP: 150 },
        details: {
          type: "table",
          items: Array.from({ length: 20 }, (_, i) => ({ url: `https://cdn.example.com/img-${i}.webp`, totalBytes: 100_000, wastedBytes: 50_000 })),
        },
      },
      "bootup-time": { details: { type: "table", items: [{ url: scriptUrl, scripting: 3000 }] } },
    },
  });

  it("reads the LCP element, render-blocking and image insights", async () => {
    const out = await adapter.parse(jsonFile("lh13.json", lh13("http://localhost:3000/_next/static/chunks/main-abc123.js")));
    const lh = out.lighthouse![0]!;
    expect(lh.lcpElement?.nodeLabel).toBe("Summer sale");
    expect(lh.renderBlockingResources?.auditId).toBe("render-blocking-insight");
    expect(lh.renderBlockingResources?.estimatedSavingsMs).toBe(900); // max of FCP/LCP savings
    const images = lh.imageOpportunities.find((o) => o.auditId === "image-delivery-insight");
    expect(images?.items).toHaveLength(15); // evidence capped
    expect(images?.estimatedSavingsBytes).toBe(20 * 50_000); // savings summed over every item
    expect(lh.developmentBuild).toBeUndefined();
  });

  it("flags reports recorded against a development build", async () => {
    const file = jsonFile("dev.json", lh13("webpack-internal:///(app-pages-browser)/./node_modules/next/dist/compiled/scheduler/cjs/scheduler.development.js"));
    expect(adapter.validate(file).warnings.join()).toMatch(/development build/);
    const out = await adapter.parse(file);
    expect(out.lighthouse![0]!.developmentBuild).toBe(true);
  });
});
