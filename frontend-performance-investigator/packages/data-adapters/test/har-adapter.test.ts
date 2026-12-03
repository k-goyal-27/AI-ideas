import { describe, expect, it } from "vitest";
import { HarAdapter } from "../src/index.js";
import { siteOf } from "../src/har/har-adapter.js";
import { fixture, jsonFile } from "./helpers.js";

const adapter = new HarAdapter();

describe("HarAdapter", () => {
  it("parses timings, sizes and types from a Chrome HAR", async () => {
    const file = fixture("har/simulated-next-shop.har");
    expect(adapter.validate(file).valid).toBe(true);
    const [har] = (await adapter.parse(file)).network!;
    expect(har!.requestCount).toBe(15);
    expect(har!).toMatchObject({ firstPartySite: "example.com", firstPartySource: "document" });
    expect(har!.pageUrl).toBe("https://shop.example.com/products");
    const doc = har!.requests.find((r) => r.isDocument)!;
    expect(doc).toMatchObject({ status: 200, waitMs: 1240, dnsMs: 12, startedAtMs: 0, transferSizeBytes: 48_000 });
    expect(har!.requests.find((r) => r.status === 404)?.failed).toBe(true);
  });

  it("counts repeats on the full URL, reports them redacted, and ignores cache hits", async () => {
    const [har] = (await adapter.parse(fixture("har/simulated-next-shop.har"))).network!;
    expect(har!.repeatedRequests).toEqual([
      { method: "GET", url: "https://shop.example.com/api/products?[REDACTED]", count: 3, resourceType: "fetch", thirdParty: false, indexes: [5, 6, 7] },
      { method: "POST", url: "https://www.youtube.com/youtubei/v1/log_event?[REDACTED]", count: 3, resourceType: "xhr", thirdParty: true, indexes: [12, 13, 14] },
    ]);
  });

  it("never copies headers, cookies, tokens or query strings into the output", async () => {
    for (const path of ["har/simulated-next-shop.har", "har/simulated-minimal.har"]) {
      const out = JSON.stringify(await adapter.parse(fixture(path)));
      expect(out).not.toMatch(/Bearer|secret|simulated-token|session=|abc123|user=42|category=/);
    }
  });

  it("treats -1 timings as missing and infers types without _resourceType", async () => {
    const file = jsonFile("firefox.har", {
      log: {
        entries: [
          { startedDateTime: "2026-01-01T00:00:00Z", time: 50, request: { method: "get", url: "https://a.test/" }, response: { status: 200, bodySize: 1000, headersSize: 200, content: { mimeType: "text/html; charset=utf-8" } }, timings: { dns: -1, connect: -1, wait: 30 } },
        ],
      },
    });
    const [har] = (await adapter.parse(file)).network!;
    expect(har!.requests[0]).toMatchObject({ method: "GET", resourceType: "document", isDocument: true, waitMs: 30, transferSizeBytes: 1200 });
    expect(har!.requests[0]!.dnsMs).toBeUndefined();
  });

  it("treats subdomains as first-party and guesses the site when the page load is missing", async () => {
    expect(siteOf("https://qa-api-v1.sniffynose.com/api")).toBe("sniffynose.com");
    expect(siteOf("https://api.shop.example.co.uk/x")).toBe("example.co.uk");
    expect(siteOf("http://localhost:3000/")).toBe("localhost");
    const entry = (url: string) => ({ request: { method: "GET", url }, response: { status: 200 }, _resourceType: "xhr" });
    const file = jsonFile("nodoc.har", {
      log: {
        entries: [
          entry("https://www.youtube.com/youtubei/v1/log_event"),
          entry("https://www.youtube.com/youtubei/v1/log_event"),
          entry("https://www.youtube.com/youtubei/v1/next"),
          entry("https://qa-api-v1.sniffynose.com/api/v1/carts"),
        ],
      },
    });
    const [har] = (await adapter.parse(file)).network!;
    expect(har!).toMatchObject({ firstPartySite: "sniffynose.com", firstPartySource: "most-requests" });
    expect(har!.requests.map((r) => r.thirdParty)).toEqual([true, true, true, false]);
  });

  it("rejects a HAR with no requests and warns about simulated data", () => {
    expect(adapter.validate(jsonFile("empty.har", { log: { entries: [] } })).valid).toBe(false);
    expect(adapter.validate(fixture("har/simulated-next-shop.har")).warnings.join(" ")).toMatch(/simulated/);
  });

  it("tags dev-server tooling, keeps it out of repeats, and infers Next.js from /_next/ assets", async () => {
    const entry = (url: string, type = "fetch") => ({
      startedDateTime: "2026-01-01T00:00:00Z", time: 1500, _resourceType: type,
      request: { method: "GET", url }, response: { status: 200, _transferSize: 100 }, timings: { wait: 10 },
    });
    const frame = "http://localhost:3000/__nextjs_original-stack-frame?file=x";
    const file = jsonFile("dev.har", {
      log: { entries: [entry("http://localhost:3000/", "document"), entry(frame), entry(frame), entry("http://localhost:3000/_next/webpack-hmr", "websocket"), entry("http://localhost:3000/_next/static/chunks/app.js", "script")] },
    });
    expect(adapter.validate(file).warnings.join(" ")).toMatch(/development server \(next dev\): 3 request/);
    const out = await adapter.parse(file);
    const har = out.network![0]!;
    expect(har.devServer).toEqual({ tool: "nextjs", requestCount: 3, errorOverlayRequests: 2 });
    expect(har.requests.map((r) => r.devTooling)).toEqual([undefined, true, true, true, undefined]);
    expect(har.repeatedRequests).toEqual([]);
    expect(out.project).toMatchObject({ framework: "nextjs" });
  });

  it("reports no dev server or framework for a plain production recording", async () => {
    const out = await adapter.parse(fixture("har/simulated-minimal.har"));
    expect(out.network![0]!.devServer).toBeUndefined();
  });
});
