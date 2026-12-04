import { describe, expect, it } from "vitest";
import { buildHar, NetworkCollector } from "../src/services/live/har-builder";
import { REACT_RECORDER_SOURCE } from "../src/services/live/react-hook";
import { fitReactExport } from "../src/services/live/recorder";
import {
  attributeToSources,
  decodeMappings,
  moduleFromUrl,
  normalizeSourceName,
  unusedMask,
  withoutLocalPath,
} from "../src/services/live/script-usage";

describe("HAR from DevTools Protocol events", () => {
  const timing = { requestTime: 100.01, dnsStart: 1, dnsEnd: 3, connectStart: 3, connectEnd: 8, sslStart: -1, sslEnd: -1, sendStart: 8, sendEnd: 9, receiveHeadersEnd: 59 };

  it("keeps timings, sizes and redirects, and never headers", () => {
    const c = new NetworkCollector();
    c.handle("Network.requestWillBeSent", { requestId: "1", request: { url: "http://a.test/", method: "GET", headers: { Cookie: "secret" } }, type: "Document", timestamp: 100, wallTime: 1_700_000_000 });
    c.handle("Network.requestWillBeSent", {
      requestId: "1",
      request: { url: "http://a.test/home", method: "GET" },
      redirectResponse: { status: 301, timing, headers: { "set-cookie": "secret" } },
      type: "Document",
      timestamp: 100.1,
      wallTime: 1_700_000_000.1,
    });
    c.handle("Network.responseReceived", { requestId: "1", type: "Document", response: { status: 200, mimeType: "text/html", timing: { ...timing, requestTime: 100.11 }, headers: { "set-cookie": "secret" } } });
    c.handle("Network.loadingFinished", { requestId: "1", timestamp: 100.2, encodedDataLength: 5000 });
    c.handle("Network.requestWillBeSent", { requestId: "2", request: { url: "http://a.test/api", method: "POST" }, type: "Fetch", timestamp: 100.3, wallTime: 1_700_000_000.3 });
    c.handle("Network.loadingFailed", { requestId: "2", timestamp: 100.4, errorText: "net::ERR_FAILED", type: "Fetch" });
    // Still open when recording stopped, with no response: left out.
    c.handle("Network.requestWillBeSent", { requestId: "3", request: { url: "http://a.test/poll", method: "GET" }, type: "XHR", timestamp: 100.5, wallTime: 1_700_000_000.5 });

    const har = buildHar(c.entries, { pageUrl: "http://a.test/home", creatorVersion: "1" }) as any;
    const entries = har.log.entries;
    expect(entries.map((e: any) => [e.request.url, e.response.status, e._resourceType])).toEqual([
      ["http://a.test/", 301, "document"],
      ["http://a.test/home", 200, "document"],
      ["http://a.test/api", 0, "fetch"],
    ]);
    expect(entries[1].time).toBeCloseTo(100, 3);
    expect(entries[1].timings).toMatchObject({ dns: 2, connect: 5, wait: 50 });
    expect(entries[1].response._transferSize).toBe(5000);
    expect(JSON.stringify(har)).not.toContain("secret");
    expect(har.log.pages[0].title).toBe("http://a.test/home");
  });

  it("keeps the dev server's hot-reload WebSocket, so the recording is recognized as a dev build", () => {
    const c = new NetworkCollector();
    c.handle("Network.requestWillBeSent", { requestId: "1", request: { url: "http://localhost:3000/", method: "GET" }, type: "Document", timestamp: 100, wallTime: 1_700_000_000 });
    c.handle("Network.loadingFinished", { requestId: "1", timestamp: 100.2, encodedDataLength: 5000 });
    c.handle("Network.webSocketCreated", { requestId: "ws", url: "ws://localhost:3000/_next/webpack-hmr" });
    c.handle("Network.webSocketWillSendHandshakeRequest", { requestId: "ws", timestamp: 100.5, wallTime: 1_700_000_000.5 });
    c.handle("Network.webSocketHandshakeResponseReceived", { requestId: "ws", timestamp: 100.51, response: { status: 101, statusText: "Switching Protocols" } });
    // Never answered: left out.
    c.handle("Network.webSocketCreated", { requestId: "ws2", url: "ws://localhost:3000/other" });

    const har = buildHar(c.entries, { creatorVersion: "1" }) as any;
    expect(har.log.entries.map((e: any) => [e.request.url, e.response.status, e._resourceType])).toEqual([
      ["http://localhost:3000/", 0, "document"],
      ["ws://localhost:3000/_next/webpack-hmr", 101, "websocket"],
    ]);
  });
});

describe("script usage", () => {
  it("marks code in ranges with count 0 as unused", () => {
    const mask = unusedMask(20, [
      { ranges: [{ startOffset: 0, endOffset: 20, count: 1 }, { startOffset: 5, endOffset: 10, count: 0 }] },
      { ranges: [{ startOffset: 12, endOffset: 15, count: 0 }] },
    ]);
    expect([...mask].join("")).toBe("00000111110011100000");
  });

  it("decodes source map segments", () => {
    // Line 0: col 0 → source 0, col 4 → source 1. Line 1: col 0 → still source 1 (fields are relative).
    expect(decodeMappings("AAAA,ICAA;AAAA")).toEqual([[[0, 0], [4, 1]], [[0, 1]]]);
    expect(decodeMappings(";;AAAA")).toEqual([[], [], [[0, 0]]]);
  });

  it("splits a script between its sources and counts unused code per source", () => {
    const source = "aaaabbbb\ncc";
    const mask = new Uint8Array(source.length);
    mask.fill(1, 4, 6); // two chars of b.js never ran
    const out = attributeToSources(source, { sources: ["webpack://_N_E/./src/a.js", "webpack://_N_E/./node_modules/b/b.js"], mappings: "AAAA,ICAA;AAAA" }, mask);
    expect(out).toEqual([
      { name: "./src/a.js", sizeBytes: 4, unusedBytes: 0 },
      { name: "./node_modules/b/b.js", sizeBytes: 6, unusedBytes: 2 },
    ]);
  });

  it("removes the developer's local folders from source paths", () => {
    expect(withoutLocalPath("../../../../Users/dev/shop/node_modules/.pnpm/react@19/node_modules/react/index.js")).toBe(
      "./node_modules/.pnpm/react@19/node_modules/react/index.js",
    );
    expect(withoutLocalPath("/Users/dev/shop/src/App.tsx")).toBe("./src/App.tsx");
    expect(withoutLocalPath("../../src/main.jsx")).toBe("./src/main.jsx");
    expect(withoutLocalPath("C:\\Users\\dev\\shop\\app\\page.tsx")).toBe("./app/page.tsx");
    expect(withoutLocalPath("./src/x.ts")).toBe("./src/x.ts");
    expect(normalizeSourceName("http://localhost:3000/src/App.tsx?t=1")).toBe("./src/App.tsx");
  });

  it("recognises single-module scripts from webpack dev builds and Vite", () => {
    expect(moduleFromUrl("webpack-internal:///(app-pages-browser)/./node_modules/lodash/lodash.js")).toMatchObject({
      kind: "eval",
      module: { name: "./node_modules/lodash/lodash.js" },
    });
    expect(moduleFromUrl("http://localhost:5173/node_modules/.vite/deps/react-dom_client.js?v=1")).toMatchObject({
      kind: "file",
      module: { packageName: "react-dom" },
    });
    expect(moduleFromUrl("http://localhost:5173/node_modules/.vite/deps/@mui_material.js")?.module.packageName).toBe("@mui/material");
    expect(moduleFromUrl("http://localhost:5173/src/App.tsx")?.module.name).toBe("./src/App.tsx");
    expect(moduleFromUrl("http://localhost:3000/_next/static/chunks/main.js")).toBeUndefined();
  });
});

describe("React recorder script", () => {
  it("is self-contained, so it survives serialization into the page", () => {
    // eslint-disable-next-line no-new-func
    expect(() => new Function(REACT_RECORDER_SOURCE)).not.toThrow();
    expect(REACT_RECORDER_SOURCE).not.toMatch(/\bimport\b|\brequire\(/);
  });
});

describe("React export size", () => {
  const exportWith = (commits: number) =>
    JSON.stringify({
      version: 5,
      _afi: { source: "live-page", droppedCommits: 3 },
      dataForRoots: [{ commitData: Array.from({ length: commits }, (_, i) => ({ duration: i, fiberActualDurations: Array.from({ length: 50 }, (_, j) => [j, 0.5]) })) }],
    });

  it("leaves an export that fits untouched", () => {
    const json = exportWith(10);
    expect(fitReactExport(json, json.length)).toEqual({ json, trimmed: 0 });
  });

  it("drops the latest commits until it fits, and counts them as dropped", () => {
    const json = exportWith(400);
    const max = Math.floor(json.length / 4);
    const { json: out, trimmed } = fitReactExport(json, max);
    const data = JSON.parse(out);
    expect(out.length).toBeLessThanOrEqual(max);
    expect(trimmed).toBeGreaterThan(0);
    expect(data.dataForRoots[0].commitData).toHaveLength(400 - trimmed);
    expect(data.dataForRoots[0].commitData[0].duration).toBe(0);
    expect(data._afi.droppedCommits).toBe(3 + trimmed);
  });
});
