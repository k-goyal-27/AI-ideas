import type { NetworkMetrics, NetworkRequest } from "@afi/shared-types";
import type { AdapterOutput, PerformanceDataAdapter, UploadedFile, ValidationResult } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";
import { redactSecrets, redactUrl, truncate } from "../core/redact.js";

const MAX_URL_LENGTH = 300;

/**
 * HTTP Archive 1.2 (DevTools → Network → Export HAR).
 *
 * Only timings, sizes, status codes and redacted URLs are kept. Headers, cookies, request bodies
 * and response content are never copied out of the uploaded file, which itself stays in memory.
 */
export class HarAdapter implements PerformanceDataAdapter {
  readonly id = "har-1.2";
  readonly source = "har" as const;
  readonly implemented = true;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".har", ".json")) return false;
    const json = readJson(file);
    return isRecord(json) && isRecord(json.log) && Array.isArray(json.log.entries);
  }

  validate(file: UploadedFile): ValidationResult {
    const result: ValidationResult = { valid: true, errors: [], warnings: [] };
    const json = readJson(file);
    if (!isRecord(json) || !isRecord(json.log) || !Array.isArray(json.log.entries)) {
      return { valid: false, errors: ["Not a HAR file: log.entries is missing."], warnings: [] };
    }
    const entries = json.log.entries.filter(isRecord);
    if (entries.length === 0) {
      return { valid: false, errors: ["The HAR file contains no requests. Record the page load with the Network panel open, then export."], warnings: [] };
    }
    if (json._simulated === true) result.warnings.push("This file is marked as simulated test data, not a real recording.");
    const urls = entries.map((e) => (isRecord(e.request) && typeof e.request.url === "string" ? e.request.url : ""));
    const dev = summarizeDevServer(urls);
    if (dev) {
      result.warnings.push(
        `Recorded against a development server (${DEV_TOOL_LABEL[dev.tool]}): ${dev.requestCount} request(s) came from dev tooling and were left out of the analysis. Timings and sizes from a dev server are not representative; record again against a production build.`,
      );
    }
    if (!entries.some((e) => (typeof e._resourceType === "string" ? e._resourceType : inferResourceType(isRecord(e.response) ? e.response : {})) === "document")) {
      result.warnings.push("No document request found: reload the page with the Network panel open so the page load is recorded.");
    }
    return result;
  }

  async parse(file: UploadedFile): Promise<AdapterOutput> {
    const json = readJson(file) as { log: { entries: unknown[]; creator?: unknown; pages?: unknown } };
    const parsed = json.log.entries
      .map((entry, index) => (isRecord(entry) ? { entry, index } : undefined))
      .filter((e): e is { entry: Record<string, unknown>; index: number } => e !== undefined);

    const startTimes = parsed.map(({ entry }) => Date.parse(String(entry.startedDateTime ?? "")));
    const firstStart = Math.min(...startTimes.filter(Number.isFinite));

    const requests: NetworkRequest[] = [];
    const repeats = new Map<string, NetworkMetrics["repeatedRequests"][number]>();
    const rawUrls = parsed.map(({ entry }) => (isRecord(entry.request) && typeof entry.request.url === "string" ? entry.request.url : ""));
    const firstParty = detectFirstParty(parsed.map(({ entry }) => entry), rawUrls, json.log.pages);

    parsed.forEach(({ entry, index }, i) => {
      const request = isRecord(entry.request) ? entry.request : {};
      const response = isRecord(entry.response) ? entry.response : {};
      const timings = isRecord(entry.timings) ? entry.timings : {};
      const rawUrl = typeof request.url === "string" ? request.url : "";
      const method = typeof request.method === "string" ? request.method.toUpperCase() : "GET";
      const status = typeof response.status === "number" ? Math.trunc(response.status) : 0;
      const resourceType = typeof entry._resourceType === "string" ? entry._resourceType : inferResourceType(response);
      const url = truncate(redactSecrets(redactUrl(rawUrl)), MAX_URL_LENGTH);
      const started = startTimes[i]!;
      const devTooling = isDevToolingUrl(rawUrl) || undefined;

      requests.push({
        index,
        url,
        method,
        status,
        resourceType,
        startedAtMs: Number.isFinite(started) && Number.isFinite(firstStart) ? started - firstStart : undefined,
        totalMs: nonNegative(entry.time),
        dnsMs: nonNegative(timings.dns),
        connectMs: nonNegative(timings.connect),
        waitMs: nonNegative(timings.wait),
        transferSizeBytes: transferSize(response),
        isDocument: resourceType === "document",
        failed: status === 0 || status >= 400,
        thirdParty: isThirdParty(rawUrl, firstParty?.site),
        devTooling,
      });

      // Dev-server tooling (error overlay, hot reload) repeats by design; it is not the app's traffic.
      if (devTooling) return;
      // Inline URLs and cache hits (Chrome marks them with _fromCache) are not real repeat downloads.
      if (rawUrl.startsWith("data:") || rawUrl.startsWith("blob:") || typeof entry._fromCache === "string") return;
      // Keyed on the full URL, so requests that differ only by query string are not counted as repeats.
      const key = `${method} ${rawUrl}`;
      const seen = repeats.get(key);
      if (seen) {
        seen.count += 1;
        seen.indexes.push(index);
      } else {
        repeats.set(key, { method, url, count: 1, resourceType, thirdParty: isThirdParty(rawUrl, firstParty?.site), indexes: [index] });
      }
    });

    const sizes = requests.map((r) => r.transferSizeBytes).filter((s): s is number => s !== undefined);
    const creator = isRecord(json.log.creator) && typeof json.log.creator.name === "string"
      ? `${json.log.creator.name}${typeof json.log.creator.version === "string" ? ` ${json.log.creator.version}` : ""}`
      : undefined;

    const metrics: NetworkMetrics = {
      fileId: file.id,
      pageUrl: requests.find((r) => r.isDocument)?.url,
      creator: creator ? truncate(redactSecrets(creator), 60) : undefined,
      firstPartySite: firstParty?.site,
      firstPartySource: firstParty?.source,
      requestCount: requests.length,
      devServer: summarizeDevServer(rawUrls),
      totalTransferBytes: sizes.length ? sizes.reduce((a, b) => a + b, 0) : undefined,
      requests,
      repeatedRequests: [...repeats.values()].filter((r) => r.count > 1).sort((a, b) => b.count - a.count),
    };
    const framework = detectFrameworkFromUrls(rawUrls, firstParty?.site);
    return { network: [metrics], project: framework };
  }
}

// ------------------------------------------------------------------ dev server

type DevTool = NonNullable<NetworkMetrics["devServer"]>["tool"];

const DEV_TOOL_LABEL: Record<DevTool, string> = { nextjs: "next dev", vite: "vite", webpack: "webpack-dev-server" };

/** Request paths that only a dev server's tooling makes (error overlay, HMR, editor links). */
const DEV_TOOLING_PATHS: [RegExp, DevTool][] = [
  [/\/__nextjs_(?:original-stack-frames?|launch-editor|source-map|devtools_config|font\/)/, "nextjs"],
  [/\/_next\/webpack-hmr|\/_next\/static\/webpack\/|\.hot-update\.(?:json|js)(?:$|\?)|\/__turbopack/, "nextjs"],
  [/\/@vite\/client|\/@react-refresh|\/@fs\/|\/__vite_ping|\/node_modules\/\.vite\//, "vite"],
  [/\/__webpack_hmr|\/sockjs-node\//, "webpack"],
];
const ERROR_OVERLAY_PATH = /\/__nextjs_original-stack-frames?(?:$|\?)/;

function pathOf(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return u.pathname + u.search;
  } catch {
    return rawUrl;
  }
}

export function isDevToolingUrl(rawUrl: string): boolean {
  const path = pathOf(rawUrl);
  return DEV_TOOLING_PATHS.some(([re]) => re.test(path));
}

export function summarizeDevServer(rawUrls: string[]): NetworkMetrics["devServer"] {
  const counts = new Map<DevTool, number>();
  let errorOverlayRequests = 0;
  for (const url of rawUrls) {
    const path = pathOf(url);
    const match = DEV_TOOLING_PATHS.find(([re]) => re.test(path));
    if (!match) continue;
    counts.set(match[1], (counts.get(match[1]) ?? 0) + 1);
    if (ERROR_OVERLAY_PATH.test(path)) errorOverlayRequests += 1;
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top) return undefined;
  return { tool: top[0], requestCount: [...counts.values()].reduce((a, b) => a + b, 0), errorOverlayRequests };
}

/** Next.js serves its assets from /_next/ on the page's own site; that is enough to name the framework. */
function detectFrameworkFromUrls(rawUrls: string[], firstPartySite: string | undefined): AdapterOutput["project"] {
  const hits = rawUrls.filter((u) => /\/_next\/(?:static|image|data)\//.test(pathOf(u)) && (!firstPartySite || siteOf(u) === firstPartySite));
  return hits.length ? { framework: "nextjs", frameworkEvidence: `${hits.length} request(s) to /_next/ assets in the HAR recording` } : undefined;
}

/** Embeds, analytics and CDNs that are never the recorded page itself; skipped when guessing the first party. */
const KNOWN_THIRD_PARTY_SITES = new Set([
  "youtube.com", "ytimg.com", "ggpht.com", "googlevideo.com", "google.com", "googleapis.com", "gstatic.com",
  "googletagmanager.com", "google-analytics.com", "doubleclick.net", "googlesyndication.com", "googleadservices.com",
  "facebook.com", "facebook.net", "fbcdn.net", "instagram.com", "twitter.com", "x.com", "linkedin.com", "licdn.com",
  "hotjar.com", "clarity.ms", "bing.com", "segment.io", "segment.com", "mixpanel.com", "amplitude.com", "sentry.io",
  "intercom.io", "intercomcdn.com", "stripe.com", "paypal.com", "cloudflare.com", "jsdelivr.net", "unpkg.com",
  "vimeo.com", "vimeocdn.com", "tiktok.com", "pinterest.com", "razorpay.com", "newrelic.com", "nr-data.net",
]);

/** Second-level labels under which registrations happen (example.co.uk, example.com.au, …). */
const TWO_PART_SUFFIXES = new Set(["co", "com", "net", "org", "gov", "edu", "ac", "ne", "or", "go"]);

/** Registrable domain ("site"), approximated without a full public-suffix list: api.shop.example.co.uk → example.co.uk. */
export function siteOf(rawUrl: string): string | undefined {
  let host: string;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    host = u.hostname.toLowerCase();
  } catch {
    return undefined;
  }
  if (/^[\d.]+$/.test(host) || host.includes(":") || !host.includes(".")) return host; // IP or localhost
  const labels = host.split(".");
  const tld = labels[labels.length - 1]!;
  const second = labels[labels.length - 2]!;
  const take = tld.length === 2 && TWO_PART_SUFFIXES.has(second) && labels.length > 2 ? 3 : 2;
  return labels.slice(-take).join(".");
}

function isThirdParty(rawUrl: string, firstPartySite: string | undefined): boolean | undefined {
  if (!firstPartySite) return undefined;
  const site = siteOf(rawUrl);
  return site === undefined ? undefined : site !== firstPartySite;
}

/**
 * The page's own site: from the document request, else from the HAR page title (Chrome stores the
 * page URL there), else the site with the most requests (a guess when the page load wasn't recorded).
 */
function detectFirstParty(
  entries: Record<string, unknown>[],
  rawUrls: string[],
  pages: unknown,
): { site: string; source: NonNullable<NetworkMetrics["firstPartySource"]> } | undefined {
  const docIndex = entries.findIndex((e) =>
    (typeof e._resourceType === "string" ? e._resourceType : inferResourceType(isRecord(e.response) ? e.response : {})) === "document");
  const fromDoc = docIndex >= 0 ? siteOf(rawUrls[docIndex]!) : undefined;
  if (fromDoc) return { site: fromDoc, source: "document" };

  const title = Array.isArray(pages) && isRecord(pages[0]) && typeof pages[0].title === "string" ? pages[0].title : "";
  const fromTitle = siteOf(title);
  if (fromTitle) return { site: fromTitle, source: "page-title" };

  const counts = new Map<string, number>();
  for (const url of rawUrls) {
    const site = siteOf(url);
    if (site && !KNOWN_THIRD_PARTY_SITES.has(site)) counts.set(site, (counts.get(site) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? { site: top[0], source: "most-requests" } : undefined;
}

/** HAR uses -1 for "not applicable". */
function nonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function transferSize(response: Record<string, unknown>): number | undefined {
  const chrome = nonNegative(response._transferSize);
  if (chrome !== undefined) return chrome;
  const body = nonNegative(response.bodySize);
  const headers = nonNegative(response.headersSize);
  return body === undefined ? undefined : body + (headers ?? 0);
}

/** Firefox and Safari exports have no `_resourceType`; fall back to the response MIME type. */
function inferResourceType(response: Record<string, unknown>): string | undefined {
  const content = isRecord(response.content) ? response.content : {};
  const mime = typeof content.mimeType === "string" ? content.mimeType.toLowerCase() : "";
  if (!mime) return undefined;
  if (mime.includes("html")) return "document";
  if (mime.includes("javascript") || mime.includes("ecmascript")) return "script";
  if (mime.includes("css")) return "stylesheet";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("font/") || mime.includes("woff")) return "font";
  if (mime.includes("json")) return "fetch";
  return "other";
}
