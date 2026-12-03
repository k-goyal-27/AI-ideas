import type { FormFactor } from "@afi/shared-types";

export type MetricKey = "lcpMs" | "cls" | "fcpMs" | "tbtMs" | "speedIndexMs";

export interface MetricThreshold {
  key: MetricKey;
  shortName: string;
  name: string;
  auditId: string;
  unit: "ms" | "unitless";
  /** Values <= good are "good". */
  good: number;
  /** Values > poor are "poor"; anything in between "needs improvement". */
  poor: number;
  source: string;
}

/*
 * Sources:
 *  - LCP, CLS, FCP: web.dev Core Web Vitals / FCP thresholds (form-factor independent).
 *  - TBT, Speed Index: Lighthouse scoring curves (they differ between mobile and desktop).
 */
const COMMON: Record<"lcpMs" | "cls" | "fcpMs", MetricThreshold> = {
  lcpMs: { key: "lcpMs", shortName: "LCP", name: "Largest Contentful Paint", auditId: "largest-contentful-paint", unit: "ms", good: 2500, poor: 4000, source: "web.dev Core Web Vitals thresholds" },
  cls: { key: "cls", shortName: "CLS", name: "Cumulative Layout Shift", auditId: "cumulative-layout-shift", unit: "unitless", good: 0.1, poor: 0.25, source: "web.dev Core Web Vitals thresholds" },
  fcpMs: { key: "fcpMs", shortName: "FCP", name: "First Contentful Paint", auditId: "first-contentful-paint", unit: "ms", good: 1800, poor: 3000, source: "web.dev FCP thresholds" },
};

const BY_FORM_FACTOR: Record<FormFactor, Record<"tbtMs" | "speedIndexMs", MetricThreshold>> = {
  mobile: {
    tbtMs: { key: "tbtMs", shortName: "TBT", name: "Total Blocking Time", auditId: "total-blocking-time", unit: "ms", good: 200, poor: 600, source: "Lighthouse mobile scoring thresholds" },
    speedIndexMs: { key: "speedIndexMs", shortName: "SI", name: "Speed Index", auditId: "speed-index", unit: "ms", good: 3400, poor: 5800, source: "Lighthouse mobile scoring thresholds" },
  },
  desktop: {
    tbtMs: { key: "tbtMs", shortName: "TBT", name: "Total Blocking Time", auditId: "total-blocking-time", unit: "ms", good: 150, poor: 350, source: "Lighthouse desktop scoring thresholds" },
    speedIndexMs: { key: "speedIndexMs", shortName: "SI", name: "Speed Index", auditId: "speed-index", unit: "ms", good: 1300, poor: 2300, source: "Lighthouse desktop scoring thresholds" },
  },
};

/** Thresholds for a form factor. Unknown form factors use the stricter-to-pass mobile values. */
export function thresholdsFor(formFactor: FormFactor | undefined): MetricThreshold[] {
  const ff = BY_FORM_FACTOR[formFactor ?? "mobile"];
  return [COMMON.lcpMs, COMMON.cls, COMMON.fcpMs, ff.tbtMs, ff.speedIndexMs];
}

/** Minimum tool-estimated savings for an opportunity to be reported at all. */
export const OPPORTUNITY_MIN = { bytes: 10 * 1024, ms: 50 };
/** Estimated savings at or above which an opportunity is rated "medium" rather than "low". */
export const OPPORTUNITY_MEDIUM = { bytes: 100 * 1024, ms: 150 };

/** Network (HAR) rules. TTFB thresholds from web.dev (good <= 800 ms, poor > 1800 ms). */
export const NETWORK_THRESHOLDS = {
  ttfb: { good: 800, poor: 1800, source: "web.dev TTFB thresholds" },
  /** fetch/xhr calls slower than this are reported. */
  slowApiMs: 1000,
  /** A single script larger than this (transferred) is reported. */
  largeScriptBytes: 500 * 1024,
  /** Total page weight above this is reported (HTTP Archive median mobile page is ~2.3 MiB). */
  heavyPageBytes: 3 * 1024 * 1024,
  /** Third-party transfer above this is reported even without repeated requests. */
  thirdPartyBytes: 500 * 1024,
  /** Third-party transfer at or above this share of the whole page is raised to medium. */
  thirdPartyDominantShare: 0.5,
} as const;
