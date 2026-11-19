import { describe, expect, it } from "vitest";
import { AnalyzeFieldsSchema, PerformanceFindingSchema } from "../src/index.js";

const baseFinding = {
  id: "f1",
  title: "LCP is poor",
  category: "core-web-vitals",
  severity: "high",
  confidence: 0.9,
  status: "confirmed",
  description: "d",
  evidence: ["LCP 5.2 s"],
  evidenceRefs: [{ fileId: "file-1", source: "lighthouse", path: "audits.largest-contentful-paint.numericValue" }],
  impact: "i",
  recommendation: "r",
  severityRationale: "rule",
  dedupeKey: "k",
  analyzerId: "a",
};

describe("PerformanceFindingSchema", () => {
  it("accepts a well-formed finding", () => {
    expect(PerformanceFindingSchema.safeParse(baseFinding).success).toBe(true);
  });
  it("requires at least one piece of evidence and one evidence reference", () => {
    expect(PerformanceFindingSchema.safeParse({ ...baseFinding, evidence: [] }).success).toBe(false);
    expect(PerformanceFindingSchema.safeParse({ ...baseFinding, evidenceRefs: [] }).success).toBe(false);
  });
  it("bounds confidence to 0..1 and severity to the known set", () => {
    expect(PerformanceFindingSchema.safeParse({ ...baseFinding, confidence: 1.2 }).success).toBe(false);
    expect(PerformanceFindingSchema.safeParse({ ...baseFinding, severity: "urgent" }).success).toBe(false);
  });
  it("requires a reason for an AI severity override", () => {
    const ai = { explanation: "e", whyItMatters: "w", userImpact: "u", recommendation: "r", severityOverride: { severity: "low", reason: "" } };
    expect(PerformanceFindingSchema.safeParse({ ...baseFinding, ai }).success).toBe(false);
  });
});

describe("AnalyzeFieldsSchema", () => {
  it("defaults useAI to false and parses the string flag", () => {
    expect(AnalyzeFieldsSchema.parse({}).useAI).toBe(false);
    expect(AnalyzeFieldsSchema.parse({ useAI: "true" }).useAI).toBe(true);
    expect(AnalyzeFieldsSchema.safeParse({ useAI: "yes" }).success).toBe(false);
  });
});
