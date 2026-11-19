import type { Framework, LighthouseMetrics, Opportunity, ResourceItem } from "@afi/shared-types";
import type { AdapterOutput, PerformanceDataAdapter, UploadedFile, ValidationResult } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";
import { redactUrl, sanitizeReportText } from "../core/redact.js";
import {
  IMAGE_OPPORTUNITY_AUDITS,
  type LhAudit,
  type LighthouseReport,
  LighthouseReportSchema,
  METRIC_AUDITS,
} from "./schema.js";

const MAX_ITEMS_PER_OPPORTUNITY = 15;

export class LighthouseAdapter implements PerformanceDataAdapter {
  readonly id = "lighthouse-json";
  readonly source = "lighthouse" as const;
  readonly implemented = true;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".json")) return false;
    const json = readJson(file);
    return (
      isRecord(json) &&
      typeof json.lighthouseVersion === "string" &&
      isRecord(json.audits) &&
      isRecord(json.categories)
    );
  }

  validate(file: UploadedFile): ValidationResult {
    const result: ValidationResult = { valid: true, errors: [], warnings: [] };
    const parsed = LighthouseReportSchema.safeParse(readJson(file));
    if (!parsed.success) {
      result.valid = false;
      result.errors.push(
        ...parsed.error.issues.slice(0, 5).map((i) => `Invalid Lighthouse report at "${i.path.join(".")}": ${i.message}`),
      );
      return result;
    }
    const report = parsed.data;
    if (report.runtimeError) {
      result.valid = false;
      result.errors.push(`Lighthouse reported a runtime error (${report.runtimeError.code}); metrics are unreliable.`);
    }
    if (!report.categories.performance) {
      result.valid = false;
      result.errors.push("The report was generated without the Performance category.");
    }
    if (report._simulated === true) {
      result.warnings.push("This file is marked as simulated test data, not a real Lighthouse run.");
    }
    const major = Number.parseInt(report.lighthouseVersion, 10);
    if (Number.isFinite(major) && major < 10) {
      result.warnings.push(`Lighthouse ${report.lighthouseVersion} is older than v10; some audits may be missing or named differently.`);
    }
    for (const auditId of Object.values(METRIC_AUDITS)) {
      if (numericValue(report.audits[auditId]) === undefined) {
        result.warnings.push(`Metric audit "${auditId}" is missing or has no value; it will be reported as unavailable.`);
      }
    }
    return result;
  }

  async parse(file: UploadedFile): Promise<AdapterOutput> {
    const report = LighthouseReportSchema.parse(readJson(file));
    const audits = report.audits;
    const rawUrl = report.finalDisplayedUrl ?? report.finalUrl ?? report.requestedUrl;
    const url = rawUrl ? redactUrl(rawUrl) : undefined;
    const formFactor = toFormFactor(report.configSettings?.formFactor);
    const perfScore = report.categories.performance?.score;

    const metrics: LighthouseMetrics = {
      fileId: file.id,
      lighthouseVersion: report.lighthouseVersion,
      url,
      fetchTime: report.fetchTime,
      formFactor,
      performanceScore: typeof perfScore === "number" ? Math.round(perfScore * 100) : undefined,
      lcpMs: numericValue(audits[METRIC_AUDITS.lcpMs]),
      cls: numericValue(audits[METRIC_AUDITS.cls]),
      fcpMs: numericValue(audits[METRIC_AUDITS.fcpMs]),
      tbtMs: numericValue(audits[METRIC_AUDITS.tbtMs]),
      speedIndexMs: numericValue(audits[METRIC_AUDITS.speedIndexMs]),
      lcpElement: extractLcpElement(audits["largest-contentful-paint-element"]),
      unusedJavaScript: extractOpportunity("unused-javascript", audits["unused-javascript"]),
      renderBlockingResources: extractOpportunity("render-blocking-resources", audits["render-blocking-resources"]),
      imageOpportunities: IMAGE_OPPORTUNITY_AUDITS.flatMap((id) => {
        const opp = extractOpportunity(id, audits[id]);
        return opp ? [opp] : [];
      }),
    };

    const framework = detectFramework(report);
    return {
      lighthouse: [metrics],
      project: {
        name: url ? safeHostname(url) : undefined,
        url,
        formFactor,
        framework: framework.framework,
        frameworkEvidence: framework.evidence,
        toolVersions: { lighthouse: report.lighthouseVersion },
      },
    };
  }
}

function numericValue(audit: LhAudit | undefined): number | undefined {
  if (!audit) return undefined;
  if (audit.scoreDisplayMode === "error" || audit.scoreDisplayMode === "notApplicable") return undefined;
  const v = audit.numericValue;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function extractOpportunity(auditId: string, audit: LhAudit | undefined): Opportunity | undefined {
  if (!audit || audit.scoreDisplayMode === "error" || audit.scoreDisplayMode === "notApplicable") return undefined;
  const details = isRecord(audit.details) ? audit.details : {};
  const rawItems = Array.isArray(details.items) ? details.items : [];
  const items: ResourceItem[] = rawItems
    .filter(isRecord)
    .filter((item) => typeof item.url === "string")
    .slice(0, MAX_ITEMS_PER_OPPORTUNITY)
    .map((item) => ({
      url: redactUrl(item.url as string),
      totalBytes: num(item.totalBytes),
      wastedBytes: num(item.wastedBytes),
      wastedPercent: num(item.wastedPercent),
      wastedMs: num(item.wastedMs),
    }));

  // Lighthouse 12+ stores savings in metricSavings; older versions use details.overallSavings*.
  const metricSavings = isRecord(audit.metricSavings) ? audit.metricSavings : {};
  const savingsMs = num(details.overallSavingsMs) ?? num(metricSavings.LCP) ?? num(metricSavings.FCP);
  const savingsBytes =
    num(details.overallSavingsBytes) ??
    (items.some((i) => i.wastedBytes !== undefined)
      ? items.reduce((sum, i) => sum + (i.wastedBytes ?? 0), 0)
      : undefined);

  return {
    auditId,
    title: sanitizeReportText(audit.title ?? auditId, 120),
    estimatedSavingsBytes: savingsBytes,
    estimatedSavingsMs: savingsMs,
    items,
  };
}

function extractLcpElement(audit: LhAudit | undefined): LighthouseMetrics["lcpElement"] {
  if (!audit || !isRecord(audit.details)) return undefined;
  // v10-11: details.items[0].node. v12+: details.items[0] is a table whose items[0].node is the element.
  const first = Array.isArray(audit.details.items) ? audit.details.items[0] : undefined;
  if (!isRecord(first)) return undefined;
  let node: unknown = first.node;
  if (!node && Array.isArray(first.items) && isRecord(first.items[0])) node = first.items[0].node;
  if (!isRecord(node)) return undefined;
  const str = (v: unknown, max: number) => (typeof v === "string" ? sanitizeReportText(v, max) : undefined);
  return {
    selector: str(node.selector, 200),
    nodeLabel: str(node.nodeLabel, 120),
    snippet: str(node.snippet, 300),
  };
}

function detectFramework(report: LighthouseReport): { framework: Framework; evidence?: string } {
  const ids = (report.stackPacks ?? []).map((p) => p.id.toLowerCase());
  if (ids.includes("next.js") || ids.includes("nextjs")) {
    return { framework: "nextjs", evidence: "Lighthouse stack pack detection: Next.js" };
  }
  if (ids.includes("react")) {
    return { framework: "react", evidence: "Lighthouse stack pack detection: React" };
  }
  return { framework: "unknown" };
}

function toFormFactor(value: string | undefined): LighthouseMetrics["formFactor"] {
  return value === "mobile" || value === "desktop" ? value : undefined;
}

function safeHostname(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}
