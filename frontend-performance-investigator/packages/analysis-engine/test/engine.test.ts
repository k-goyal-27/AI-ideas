import type { PerformanceFinding } from "@afi/shared-types";
import { describe, expect, it } from "vitest";
import { type Analyzer, AnalysisEngine, createDefaultAnalysisEngine, dedupeFindings } from "../src/index.js";
import { dataWith } from "./helpers.js";

const finding = (over: Partial<PerformanceFinding>): PerformanceFinding => ({
  id: "x",
  title: "t",
  category: "network",
  severity: "low",
  confidence: 0.5,
  status: "potential",
  description: "d",
  evidence: ["e"],
  evidenceRefs: [{ fileId: "f", source: "har", path: "log.entries[0]" }],
  impact: "i",
  recommendation: "r",
  severityRationale: "rule",
  dedupeKey: "k",
  analyzerId: "a",
  ...over,
});

describe("AnalysisEngine", () => {
  it("skips analyzers whose data is missing and says why", () => {
    const result = createDefaultAnalysisEngine().run(dataWith([]));
    expect(result.analyzersRun).toEqual([]);
    expect(result.analyzersSkipped[0]?.reason).toMatch(/No lighthouse data/);
  });

  it("supports new analyzers through registration alone (extensibility)", () => {
    const custom: Analyzer = {
      id: "custom",
      description: "test analyzer for network data",
      requires: ["network"],
      analyze: (data) => data.network.map((n) => finding({ id: `net-${n.fileId}`, dedupeKey: n.fileId })),
    };
    const engine = new AnalysisEngine().register(custom);
    const data = dataWith([]);
    data.network.push({ fileId: "h1", requestCount: 1, requests: [], repeatedRequests: [] });
    const result = engine.run(data);
    expect(result.analyzersRun).toEqual(["custom"]);
    expect(result.findings.map((f) => f.id)).toEqual(["net-h1"]);
  });

  it("rejects findings without evidence from a misbehaving analyzer", () => {
    const bad: Analyzer = { id: "bad", description: "", requires: [], analyze: () => [finding({ evidence: [] })] };
    const result = new AnalysisEngine().register(bad).run(dataWith([]));
    expect(result.findings).toEqual([]);
    expect(result.analyzersSkipped[0]?.reason).toMatch(/Analyzer failed/);
  });

  it("orders findings by priority and counts severities", () => {
    const result = createDefaultAnalysisEngine().run(dataWith([{ lcpMs: 9000, cls: 0.15 }]));
    expect(result.findings.map((f) => f.severity)).toEqual(["critical", "medium"]);
    expect(result.severityCounts).toEqual({ critical: 1, high: 0, medium: 1, low: 0 });
  });
});

describe("dedupeFindings", () => {
  it("merges findings with the same key, keeping the most severe and all evidence", () => {
    const merged = dedupeFindings([
      finding({ id: "a", severity: "medium", evidence: ["one"], confidence: 0.6 }),
      finding({ id: "b", severity: "high", evidence: ["two"], status: "confirmed", confidence: 0.9, evidenceRefs: [{ fileId: "g", source: "har", path: "p" }] }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: "b", severity: "high", status: "confirmed", confidence: 0.9 });
    expect(merged[0]!.evidence).toEqual(["one", "two"]);
    expect(merged[0]!.evidenceRefs).toHaveLength(2);
  });
});
