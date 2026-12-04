import { describe, expect, it } from "vitest";
import { LiveScriptsAdapter, ReactProfilerAdapter, WebpackStatsAdapter } from "../src/index.js";
import { packageOf } from "../src/bundle/webpack-stats-adapter.js";
import { fixture, jsonFile } from "./helpers.js";

describe("WebpackStatsAdapter", () => {
  const adapter = new WebpackStatsAdapter();

  it("summarizes chunks, packages and duplicates", async () => {
    const file = fixture("bundle/simulated-webpack-stats.json");
    expect(adapter.validate(file).valid).toBe(true);
    const [b] = (await adapter.parse(file)).bundle!;
    expect(b).toBeDefined();
    // Source maps and CSS are not JavaScript; the lazy dashboard chunk is not initial.
    expect(b!.initialJsBytes).toBe(184000 + 412000);
    expect(b!.totalJsBytes).toBe(184000 + 412000 + 236000);
    expect(b!.totalSizeBytes).toBe(184000 + 412000 + 236000 + 38000);
    expect(b!.largestPackages[0]).toEqual({ packageName: "lodash", size: 1088000, moduleCount: 2, initial: true });
    expect(b!.largestPackages.find((p) => p.packageName === "chart.js")?.initial).toBe(false);
    expect(b!.largestPackages.find((p) => p.packageName === "moment")?.moduleCount).toBe(4);
    expect(b!.duplicatePackages).toEqual([
      { packageName: "lodash", installPaths: ["node_modules/chart-helpers/node_modules/lodash", "node_modules/lodash"] },
    ]);
    // Concatenated modules are split into their parts; webpack runtime modules are left out.
    expect(b!.moduleCount).toBe(19);
    expect(b!.largestModules.some((m) => m.name.includes("+ 4 modules") || m.name.startsWith("webpack/runtime"))).toBe(false);
  });

  it("reads modules nested in chunks and picks the client build of a multi-compiler stats file", async () => {
    const multi = {
      version: "5.90.0",
      children: [
        { name: "server", assets: [{ name: "server.js", size: 999, chunks: ["s"] }], chunks: [{ id: "s", names: ["server"], size: 999, initial: true }] },
        {
          name: "client",
          assets: [{ name: "app.js", size: 300, chunks: ["a"] }],
          chunks: [{ id: "a", names: ["app"], size: 300, initial: true, modules: [{ name: "./node_modules/@scope/ui/index.js", size: 250 }] }],
        },
      ],
    };
    const file = jsonFile("stats.json", multi);
    expect(adapter.canHandle(file)).toBe(true);
    const [b] = (await adapter.parse(file)).bundle!;
    expect(b!.initialJsBytes).toBe(300);
    expect(b!.largestPackages).toEqual([{ packageName: "@scope/ui", size: 250, moduleCount: 1, initial: true }]);
  });

  it("rejects stats without modules or assets", () => {
    expect(adapter.validate(jsonFile("stats.json", { version: "5.0.0", chunks: [] })).valid).toBe(false);
  });

  it.each([
    ["./node_modules/react-dom/index.js", "react-dom"],
    ["./node_modules/@mui/material/Button/Button.js", "@mui/material"],
    ["babel-loader!./node_modules/a/node_modules/b/x.js", "b"],
    ["./node_modules/.pnpm/lodash@4.17.21/node_modules/lodash/lodash.js", "lodash"],
    ["./src/App.tsx", undefined],
  ])("packageOf(%s) = %s", (name, pkg) => {
    expect(packageOf(name)).toBe(pkg);
  });
});

describe("ReactProfilerAdapter", () => {
  const adapter = new ReactProfilerAdapter();

  it("aggregates commit and component timings with render reasons", async () => {
    const file = fixture("profiler/simulated-profile-v5.json");
    expect(adapter.validate(file).valid).toBe(true);
    const [p] = (await adapter.parse(file)).reactProfiler!;
    expect(p!.commitCount).toBe(3);
    expect(p!.commits.map((c) => c.durationMs)).toEqual([48.2, 31, 6.4]);
    expect(p!.rootNames).toEqual(["App"]);
    expect(p!.hasRenderReasons).toBe(true);

    const card = p!.components.find((c) => c.name === "ProductCard")!;
    expect(card).toMatchObject({ instances: 3, renderCount: 6, selfDurationMs: 60.9 });
    expect(card.renderReasons).toEqual(["props: onAdd (6×)"]);
    expect(p!.components[0]!.name).toBe("ProductCard");

    // CartDrawer mounted during recording: its name comes from the operations log, not the snapshot.
    const drawer = p!.components.find((c) => c.name === "CartDrawer")!;
    expect(drawer).toMatchObject({ renderCount: 2, renderReasons: ["first mount (1×)", "state changed (1×)"] });
    expect(p!.components.find((c) => c.name === "Header")?.renderReasons).toEqual(["parent rendered (1×)", "context changed (1×)"]);
  });

  it("fails gracefully on an unknown export version and on empty profiles", () => {
    expect(adapter.validate(jsonFile("p.json", { version: 4, dataForRoots: [] })).errors.join()).toMatch(/version 4 is not supported/);
    expect(adapter.validate(jsonFile("p.json", { version: 5, dataForRoots: [{ commitData: [] }] })).errors.join()).toMatch(/no commits/);
  });

  it("keeps commit timings when component names are missing", async () => {
    const file = jsonFile("p.json", { version: 5, dataForRoots: [{ displayName: "Root", commitData: [{ duration: 12, fiberActualDurations: [[9, 11]] }] }] });
    const [p] = (await adapter.parse(file)).reactProfiler!;
    expect(p!.commits).toHaveLength(1);
    expect(p!.components).toEqual([]);
  });
});

describe("LiveScriptsAdapter", () => {
  const adapter = new LiveScriptsAdapter();
  const recording = {
    kind: "afi-live-scripts",
    version: 1,
    pageUrl: "http://localhost:3000/",
    recordedAt: "2026-12-04T00:00:00.000Z",
    durationMs: 5000,
    scripts: [
      {
        url: "http://localhost:3000/assets/index.js?v=secret-token",
        kind: "file",
        sizeBytes: 1000,
        unusedBytes: 600,
        initial: true,
        sources: [
          { name: "./node_modules/react-dom/client.js", sizeBytes: 700, unusedBytes: 500 },
          { name: "./node_modules/a/node_modules/react-dom/x.js", sizeBytes: 100, unusedBytes: 50 },
          { name: "./src/App.tsx", sizeBytes: 200, unusedBytes: 50 },
        ],
      },
      { url: "http://localhost:3000/assets/chart.js", kind: "file", sizeBytes: 300, unusedBytes: 30, initial: false, sources: [{ name: "./node_modules/chart.js/dist/chart.js", sizeBytes: 300, unusedBytes: 30 }] },
      { url: "http://localhost:3000/", kind: "inline", sizeBytes: 50, unusedBytes: 0, initial: true },
    ],
  };

  it("turns a recording into bundle metrics with unused code", async () => {
    const file = jsonFile("live-scripts.json", recording);
    expect(adapter.canHandle(file)).toBe(true);
    expect(new WebpackStatsAdapter().canHandle(file)).toBe(false);
    expect(adapter.validate(file).valid).toBe(true);
    const [b] = (await adapter.parse(file)).bundle!;
    expect(b).toMatchObject({ source: "live-page", totalJsBytes: 1350, initialJsBytes: 1050, unusedJsBytes: 630, moduleCount: 4 });
    expect(b!.largestPackages[0]).toEqual({ packageName: "react-dom", size: 800, moduleCount: 2, initial: true, unusedBytes: 550 });
    expect(b!.largestPackages.find((p) => p.packageName === "chart.js")?.initial).toBe(false);
    expect(b!.duplicatePackages.map((d) => d.packageName)).toEqual(["react-dom"]);
    expect(JSON.stringify(b)).not.toContain("secret-token");
    expect(b!.notes).toEqual([]);
  });

  it("explains missing package data when scripts have no source maps", async () => {
    const bare = { ...recording, scripts: [{ url: "https://shop.test/main.js", kind: "file", sizeBytes: 500, unusedBytes: 100, initial: true }] };
    const [b] = (await adapter.parse(jsonFile("live-scripts.json", bare))).bundle!;
    expect(b!.notes?.join()).toMatch(/no source maps/);
  });

  it("rejects malformed recordings", () => {
    expect(adapter.validate(jsonFile("live-scripts.json", { kind: "afi-live-scripts", version: 1 })).valid).toBe(false);
  });
});

describe("ReactProfilerAdapter with a live recording", () => {
  it("reads the recorder's metadata and flags minified names", async () => {
    const commit = (ids: number[]) => ({ duration: 0, timestamp: 1, fiberActualDurations: ids.map((i) => [i, 0]), fiberSelfDurations: ids.map((i) => [i, 0]) });
    const snap = (id: number, displayName: string) => [id, { id, displayName, type: 5, children: [] }];
    const profile = {
      version: 5,
      _afi: { source: "live-page", reactVersion: "19.2.0", devBuild: false, timingsAvailable: false, droppedCommits: 0 },
      dataForRoots: [{ rootID: 0, displayName: "Page", commitData: [commit([1, 2, 3]), commit([1, 1, 2])], snapshots: [snap(1, "vd"), snap(2, "n"), snap(3, "App")] }],
    };
    const [p] = (await new ReactProfilerAdapter().parse(jsonFile("live-react.json", profile))).reactProfiler!;
    expect(p).toMatchObject({ source: "live-page", reactVersion: "19.2.0", devBuild: false, timingsAvailable: false, namesMinified: true });
    expect(p!.components[0]).toMatchObject({ name: "vd", renderCount: 3 });
  });
});
