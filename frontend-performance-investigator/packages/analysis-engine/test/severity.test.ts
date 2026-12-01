import { describe, expect, it } from "vitest";
import { priorityScore, rateMetric, severityForMetric, severityForOpportunity, thresholdsFor } from "../src/index.js";

const lcp = thresholdsFor("mobile").find((t) => t.key === "lcpMs")!;
const cls = thresholdsFor("mobile").find((t) => t.key === "cls")!;

describe("severityForMetric (LCP: good 2.5 s, poor 4 s)", () => {
  it.each([
    [2500, null],
    [2501, "medium"],
    [4000, "medium"],
    [4001, "high"],
    [8000, "high"],
    [8001, "critical"],
  ])("%d ms → %s", (value, expected) => {
    expect(severityForMetric(value, lcp)?.severity ?? null).toBe(expected);
  });

  it("explains its decision with the threshold used", () => {
    expect(severityForMetric(5000, lcp)?.rationale).toMatch(/exceeds the "poor" threshold of 4\.0 s/);
  });

  it("handles unitless CLS", () => {
    expect(severityForMetric(0.18, cls)?.severity).toBe("medium");
    expect(severityForMetric(0.6, cls)?.severity).toBe("critical");
  });
});

describe("rateMetric", () => {
  it("rates by threshold", () => {
    expect(rateMetric(1000, lcp)).toBe("good");
    expect(rateMetric(3000, lcp)).toBe("needs-improvement");
    expect(rateMetric(4500, lcp)).toBe("poor");
  });
});

describe("form-factor thresholds", () => {
  it("uses stricter TBT thresholds on desktop", () => {
    expect(thresholdsFor("desktop").find((t) => t.key === "tbtMs")!.poor).toBe(350);
    expect(thresholdsFor("mobile").find((t) => t.key === "tbtMs")!.poor).toBe(600);
    expect(thresholdsFor(undefined).find((t) => t.key === "tbtMs")!.poor).toBe(600);
  });
});

describe("severityForOpportunity", () => {
  it("ignores tiny savings", () => expect(severityForOpportunity({ bytes: 5000, ms: 10 })).toBeNull());
  it("rates small savings low", () => expect(severityForOpportunity({ bytes: 50 * 1024 })?.severity).toBe("low"));
  it("rates large savings medium (capped)", () => {
    expect(severityForOpportunity({ bytes: 5 * 1024 * 1024, ms: 5000 })?.severity).toBe("medium");
    expect(severityForOpportunity({ ms: 150 })?.severity).toBe("medium");
  });
});

describe("priorityScore", () => {
  it("ranks confirmed above potential at equal severity", () => {
    expect(priorityScore({ severity: "high", confidence: 0.8, status: "confirmed" })).toBeGreaterThan(
      priorityScore({ severity: "high", confidence: 0.8, status: "potential" }),
    );
  });
});
