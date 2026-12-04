import { describe, expect, it } from "vitest";
import {
  AdapterRegistry,
  createDefaultAdapterRegistry,
  type PerformanceDataAdapter,
  type UploadedFile,
} from "../src/index.js";
import { fixture, jsonFile } from "./helpers.js";

describe("format detection", () => {
  const registry = createDefaultAdapterRegistry();
  it.each([
    ["lighthouse/simulated-lighthouse-12-mobile.json", "lighthouse"],
    ["har/simulated-minimal.har", "har"],
    ["bundle/simulated-webpack-stats.json", "bundle"],
    ["profiler/simulated-profile-v5.json", "react-profiler"],
  ])("%s → %s", (path, source) => {
    expect(registry.detect(fixture(path))?.source).toBe(source);
  });

  it("detects ZIP archives by magic bytes, not by name alone", () => {
    const zip: UploadedFile = { id: "z", name: "src.zip", size: 4, buffer: new Uint8Array([0x50, 0x4b, 0x03, 0x04]) };
    const fake: UploadedFile = { id: "f", name: "src.zip", size: 4, buffer: new TextEncoder().encode("nope") };
    expect(registry.detect(zip)?.source).toBe("source-code");
    expect(registry.detect(fake)).toBeUndefined();
  });

  it("returns undefined for unknown JSON", () => {
    expect(registry.detect(jsonFile("x.json", { hello: "world" }))).toBeUndefined();
  });
});

describe("AdapterRegistry.process", () => {
  it("parses supported files and reports every other file honestly", async () => {
    const registry = createDefaultAdapterRegistry();
    const data = await registry.process(
      [
        fixture("lighthouse/simulated-lighthouse-12-mobile.json", "a"),
        fixture("bundle/simulated-webpack-stats.json", "b"),
        fixture("lighthouse/invalid-runtime-error.json", "c"),
        jsonFile("unknown.json", { foo: 1 }, "d"),
      ],
      { projectName: "Demo shop" },
    );
    expect(data.files.map((f) => f.status)).toEqual(["parsed", "parsed", "invalid", "unrecognized"]);
    expect(data.bundle).toHaveLength(1);
    expect(data.lighthouse).toHaveLength(1);
    expect(data.network).toHaveLength(0);
    expect(data.project.name).toBe("Demo shop");
    expect(data.project.framework).toBe("nextjs");
  });

  it("accepts a new adapter without changes to the registry", async () => {
    const custom: PerformanceDataAdapter = {
      id: "custom-vitals",
      source: "lighthouse",
      implemented: true,
      canHandle: (f) => f.name.endsWith(".vitals.json"),
      validate: () => ({ valid: true, errors: [], warnings: [] }),
      parse: async (f) => ({ lighthouse: [{ fileId: f.id, lighthouseVersion: "custom", lcpMs: 3000, imageOpportunities: [] }] }),
    };
    const registry = new AdapterRegistry().register(custom);
    const data = await registry.process([jsonFile("page.vitals.json", {})]);
    expect(data.lighthouse[0]?.lcpMs).toBe(3000);
    expect(() => registry.register(custom)).toThrow(/already registered/);
  });

  it("marks a file invalid when parsing throws", async () => {
    const broken: PerformanceDataAdapter = {
      id: "broken",
      source: "har",
      implemented: true,
      canHandle: () => true,
      validate: () => ({ valid: true, errors: [], warnings: [] }),
      parse: async () => {
        throw new Error("boom");
      },
    };
    const data = await new AdapterRegistry().register(broken).process([jsonFile("x.json", {})]);
    expect(data.files[0]).toMatchObject({ status: "invalid" });
    expect(data.files[0]?.messages.join()).toContain("boom");
  });
});
