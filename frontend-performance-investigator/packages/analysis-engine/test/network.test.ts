import type { NetworkMetrics, NetworkRequest, SourceApiCall, SourceCodeAnalysis } from "@afi/shared-types";
import { describe, expect, it } from "vitest";
import { createDefaultAnalysisEngine, NetworkAnalyzer } from "../src/index.js";
import { dataWith } from "./helpers.js";

let n = 0;
function req(r: Partial<NetworkRequest>): NetworkRequest {
  return { index: n++, url: "https://a.test/x", method: "GET", status: 200, isDocument: false, failed: false, ...r };
}
function run(requests: NetworkRequest[], extra: Partial<NetworkMetrics> = {}, apiCalls: SourceApiCall[] = []) {
  const data = dataWith();
  if (apiCalls.length) data.sourceCode = [source(apiCalls)];
  data.network = [{ fileId: "h", requestCount: requests.length, requests, repeatedRequests: [], ...extra }];
  return new NetworkAnalyzer().analyze(data);
}
function source(apiCalls: SourceApiCall[]): SourceCodeAnalysis {
  return { fileId: "src", framework: "nextjs", filesAnalyzed: 1, filesSkipped: 0, parseErrors: [], dependencies: {}, heavyImports: [], images: [], scripts: [], patterns: [], apiCalls, config: {} };
}
const call = (over: Partial<SourceApiCall>): SourceApiCall => ({
  file: "app/page.tsx", line: 17, component: "HomePage", snippet: 'await fetch("/api/products");', method: "GET",
  urlPattern: "/api/products", dynamic: false, relative: false, inEffect: true, effectDeps: "empty", runtime: "client", usedBy: [], viaQueryCache: false, ...over,
});
const ids = (fs: { id: string }[]) => fs.map((f) => f.id);

describe("NetworkAnalyzer", () => {
  it("rates document TTFB with web.dev thresholds", () => {
    expect(run([req({ isDocument: true, resourceType: "document", waitMs: 800 })])).toHaveLength(0);
    expect(run([req({ isDocument: true, resourceType: "document", waitMs: 801 })])[0]?.severity).toBe("medium");
    expect(run([req({ isDocument: true, resourceType: "document", waitMs: 1801 })])[0]?.severity).toBe("high");
  });

  it("reports duplicate API calls as medium and duplicate assets as low", () => {
    const f = run([], {
      repeatedRequests: [
        { method: "GET", url: "https://a.test/api", count: 3, resourceType: "fetch", indexes: [1, 2, 3] },
        { method: "GET", url: "https://a.test/logo.png", count: 2, resourceType: "image", indexes: [4, 5] },
      ],
    });
    expect(f.map((x) => [x.id, x.severity])).toEqual([["har-duplicate-api-h", "medium"], ["har-duplicate-assets-h", "low"]]);
    expect(f[0]!.evidence[0]).toContain("3 times");
  });

  it("keeps third-party repeats and slow calls out of the app's own findings", () => {
    const f = run([req({ resourceType: "xhr", totalMs: 2000, thirdParty: true, url: "https://www.youtube.com/x" })], {
      firstPartySite: "example.com",
      repeatedRequests: [{ method: "POST", url: "https://www.youtube.com/log_event", count: 3, resourceType: "xhr", thirdParty: true, indexes: [0, 1, 2] }],
    });
    expect(f.map((x) => [x.id, x.severity])).toEqual([["har-third-party-h", "low"]]);
    expect(f[0]!.evidence.join(" ")).toContain("www.youtube.com");
  });

  it("flags slow API calls, large scripts and failed requests only past their thresholds", () => {
    expect(run([req({ resourceType: "fetch", totalMs: 1000 }), req({ resourceType: "script", transferSizeBytes: 500 * 1024 })])).toHaveLength(0);
    const f = run([
      req({ resourceType: "xhr", totalMs: 1500 }),
      req({ resourceType: "script", transferSizeBytes: 600 * 1024 }),
      req({ status: 404, failed: true }),
    ]);
    expect(ids(f)).toEqual(["har-slow-api-h", "har-large-scripts-h", "har-failed-requests-h"]);
    expect(f.every((x) => x.status === "confirmed" && x.evidenceRefs[0]!.source === "har")).toBe(true);
  });

  it("reports page weight above 3 MiB", () => {
    expect(run([], { totalTransferBytes: 3 * 1024 * 1024 })).toHaveLength(0);
    expect(ids(run([req({ resourceType: "image", transferSizeBytes: 4e6 })], { totalTransferBytes: 4e6 }))).toEqual(["har-page-weight-h"]);
  });
});

describe("NetworkAnalyzer with source code", () => {
  const repeated = { repeatedRequests: [{ method: "GET", url: "https://shop.test/api/products?[REDACTED]", count: 3, resourceType: "fetch", indexes: [1, 2, 3] }] };

  it("points a repeated API call at the line that makes it, with a likely cause", () => {
    const [f] = run([], repeated, [call({})]);
    expect(f!.title).toBe("/api/products is fetched 3 times in one page load (HomePage)");
    expect(f!.evidence).toContain('app/page.tsx:17 (HomePage) → await fetch("/api/products");');
    expect(f!.evidence.join(" ")).toContain("mounted 3 times");
    expect(f!.evidenceRefs).toContainEqual({ fileId: "src", source: "source-code", path: "app/page.tsx:17" });
    expect(f!.severity).toBe("medium");
  });

  it("explains repeats from several components and from effects without dependencies", () => {
    const many = run([], repeated, [call({}), call({ file: "components/Grid.tsx", line: 4, component: "Grid" })])[0]!;
    expect(many.evidence.join(" ")).toContain("2 components call this endpoint separately");
    const noDeps = run([], repeated, [call({ effectDeps: "none" })])[0]!;
    expect(noDeps.evidence.join(" ")).toContain("no dependency array");
  });

  it("ignores other methods, other paths and third-party requests; template URLs match by prefix", () => {
    expect(run([], repeated, [call({ method: "POST" })])[0]!.evidenceRefs.some((r) => r.source === "source-code")).toBe(false);
    expect(run([], repeated, [call({ urlPattern: "/api/product" })])[0]!.evidenceRefs.some((r) => r.source === "source-code")).toBe(false);
    const slow = run([req({ resourceType: "fetch", totalMs: 1500, url: "https://shop.test/api/users/42" })], {}, [call({ urlPattern: "/api/users/*", dynamic: true, line: 9 })]);
    expect(slow[0]!.evidence).toContain('app/page.tsx:9 (HomePage) → await fetch("/api/products");');
    const third = run([req({ resourceType: "fetch", totalMs: 1500, thirdParty: true, url: "https://other.test/api/products" })], {}, [call({})]);
    expect(third.find((f) => f.id === "har-slow-api-h")).toBeUndefined();
  });

  it("adds no code locations without source code", () => {
    const [f] = run([], repeated);
    expect(f!.title).toBe("/api/products is fetched 3 times in one page load");
    expect(f!.evidence).toEqual(["GET https://shop.test/api/products?[REDACTED] requested 3 times."]);
  });
});

describe("an API on another host than the page", () => {
  it("is recognised from the source and its requests count as the app's own", () => {
    const reviews = call({ file: "src/service/reviews.ts", line: 4, component: undefined, function: "getReviews", urlPattern: "google/reviews", relative: true, inEffect: false, effectDeps: undefined,
      usedBy: [{ file: "src/components/Footer.tsx", line: 9, component: "Footer" }], viaQueryCache: true });
    const data = dataWith();
    data.sourceCode = [source([reviews])];
    data.network = [{
      fileId: "h", firstPartySite: "localhost", requestCount: 2, repeatedRequests: [],
      requests: [
        req({ resourceType: "xhr", totalMs: 2100, thirdParty: true, url: "https://api.shop.test/api/v1/google/reviews?[REDACTED]" }),
        req({ resourceType: "xhr", totalMs: 2100, thirdParty: true, url: "https://www.youtube.com/api/v1/google/reviews" , method: "POST" }),
      ],
    }];
    const findings = createDefaultAnalysisEngine().run(data).findings;
    expect(data.network[0]!.apiHosts).toEqual(["api.shop.test"]);
    expect(data.network[0]!.requests.map((r) => r.thirdParty)).toEqual([false, true]);
    const slow = findings.find((f) => f.id === "har-slow-api-h")!;
    expect(slow.evidence).toContain("src/components/Footer.tsx:9 (Footer)");
    expect(slow.evidence.join(" ")).toContain("getReviews() is used by this component (through a React Query/SWR hook)");
  });

  it("is not claimed from a single generic word", () => {
    const data = dataWith();
    data.sourceCode = [source([call({ urlPattern: "search", relative: true })])];
    data.network = [{ fileId: "h", requestCount: 1, repeatedRequests: [], requests: [req({ resourceType: "xhr", thirdParty: true, url: "https://other.test/search" })] }];
    createDefaultAnalysisEngine().run(data);
    expect(data.network[0]!.apiHosts).toBeUndefined();
  });

  it("leaves dev tooling out of slow/failed findings and reports error-overlay activity", () => {
    const dev = req({ resourceType: "fetch", totalMs: 1500, status: 500, failed: true, devTooling: true, url: "http://localhost:3000/__nextjs_original-stack-frame?[REDACTED]" });
    const f = run([dev], { devServer: { tool: "nextjs", requestCount: 1, errorOverlayRequests: 1 } });
    expect(f.map((x) => [x.id, x.severity, x.status])).toEqual([["har-dev-overlay-errors-h", "medium", "potential"]]);
  });

  it("raises third-party activity to medium when it dominates the page weight", () => {
    const yt = req({ resourceType: "media", thirdParty: true, transferSizeBytes: 900_000, url: "https://rr2---sn-x.googlevideo.com/videoplayback" });
    const own = req({ resourceType: "script", thirdParty: false, transferSizeBytes: 100_000 });
    const [f] = run([yt, own], { totalTransferBytes: 1_000_000 });
    expect(f).toMatchObject({ id: "har-third-party-h", severity: "medium" });
    expect(f!.title).toMatch(/90% of the page weight.*mostly YouTube/);
  });
});

