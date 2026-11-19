import { describe, expect, it } from "vitest";
import { buildPromptPayload, findUntraceableQuantities, collectAllowedNumbers, validateAiOutput } from "../src/index.js";
import { data, entry, findings, validResponse } from "./helpers.js";

const payload = buildPromptPayload({ data, findings });

describe("validateAiOutput", () => {
  it("accepts a valid response and normalizes nulls", () => {
    const out = validateAiOutput(validResponse(), findings, payload);
    expect(out.fatal).toBe(false);
    expect(out.problems).toEqual([]);
    expect(out.output?.findings[0]?.suggestedCode).toBeUndefined();
    expect(out.output?.findings[0]?.severityOverride).toBeUndefined();
  });

  it("strips markdown fences", () => {
    expect(validateAiOutput("```json\n" + validResponse() + "\n```", findings, payload).fatal).toBe(false);
  });

  it("treats malformed JSON and schema violations as fatal", () => {
    expect(validateAiOutput("not json", findings, payload).fatal).toBe(true);
    expect(validateAiOutput(JSON.stringify({ summary: "x" }), findings, payload).fatal).toBe(true);
  });

  it("rejects a severity override without a reason", () => {
    const raw = validResponse({ findings: [entry("cwv-lcp-f1", { severityOverride: { severity: "low", reason: "" } }), entry("src-effect-1")] });
    expect(validateAiOutput(raw, findings, payload).fatal).toBe(true);
  });

  it("drops entries with unknown finding ids", () => {
    const raw = validResponse({ findings: [entry("cwv-lcp-f1"), entry("src-effect-1"), entry("made-up")] });
    const out = validateAiOutput(raw, findings, payload);
    expect(out.output?.findings.map((f) => f.findingId)).toEqual(["cwv-lcp-f1", "src-effect-1"]);
    expect(out.problems.join()).toMatch(/Unknown findingId "made-up"/);
  });

  it("drops entries that invent measurements or promise specific savings", () => {
    const raw = validResponse({ findings: [entry("cwv-lcp-f1", { recommendation: "This will cut LCP by 1.7 s." }), entry("src-effect-1")] });
    const out = validateAiOutput(raw, findings, payload);
    expect(out.output?.findings.map((f) => f.findingId)).toEqual(["src-effect-1"]);
    expect(out.problems.join()).toMatch(/not present in the evidence \(1\.7 s\)/);
  });

  it("allows numbers that come from the evidence, including unit conversions", () => {
    const raw = validResponse({ findings: [entry("cwv-lcp-f1", { explanation: "LCP is 5.2 s, above the 2.5 s threshold (5210 ms)." }), entry("src-effect-1")] });
    expect(validateAiOutput(raw, findings, payload).problems).toEqual([]);
  });

  it("drops entries that call a potential issue confirmed", () => {
    const raw = validResponse({ findings: [entry("cwv-lcp-f1"), entry("src-effect-1", { explanation: "This problem is confirmed by the code." })] });
    const out = validateAiOutput(raw, findings, payload);
    expect(out.problems.join()).toMatch(/potential issue but was described as confirmed/);
  });

  it("reports missing explanations and invalid priority entries", () => {
    const raw = validResponse({ findings: [entry("cwv-lcp-f1")], priorityOrder: [{ findingId: "nope", rationale: "x" }] });
    const out = validateAiOutput(raw, findings, payload);
    expect(out.problems.join()).toMatch(/Missing explanation for findingId "src-effect-1"/);
    expect(out.output?.priorityOrder).toEqual([]);
  });
});

describe("findUntraceableQuantities", () => {
  it("finds number+unit claims that are not in the allowed set", () => {
    const allowed = collectAllowedNumbers({ lcpMs: 5210 });
    expect(findUntraceableQuantities("LCP is 5.2 s but could be 3 s", allowed)).toEqual(["3 s"]);
  });
});
