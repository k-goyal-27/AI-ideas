import type { NetworkMetrics, NetworkRequest } from "@afi/shared-types";
import { describe, expect, it } from "vitest";
import { NetworkAnalyzer } from "../src/index.js";
import { dataWith } from "./helpers.js";

let n = 0;
function req(r: Partial<NetworkRequest>): NetworkRequest {
  return { index: n++, url: "https://a.test/x", method: "GET", status: 200, isDocument: false, failed: false, ...r };
}
function run(requests: NetworkRequest[], extra: Partial<NetworkMetrics> = {}) {
  const data = dataWith();
  data.network = [{ fileId: "h", requestCount: requests.length, requests, repeatedRequests: [], ...extra }];
  return new NetworkAnalyzer().analyze(data);
}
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
