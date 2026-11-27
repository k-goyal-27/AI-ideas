import type { EvidenceRef, NetworkMetrics, NetworkRequest, NormalizedPerformanceData, PerformanceFinding, Severity, SourceCodeAnalysis } from "@afi/shared-types";
import type { Analyzer } from "../core/analyzer.js";
import { NETWORK_THRESHOLDS as T } from "../rules/thresholds.js";
import { callSiteLines, callSitesFor, likelyRepeatCause, requestPath, type CallSite } from "../rules/api-match.js";
import { formatBytes, formatMs } from "../utils/format.js";

/** A HAR is a single recording on one machine and network, so timings vary between runs. */
const RECORDING_CONFIDENCE = 0.75;
const MAX_ITEMS = 5;
const API_TYPES = new Set(["fetch", "xhr"]);

/**
 * Findings measured in a HAR recording: slow document response, duplicate requests,
 * slow API calls, heavy scripts or pages, and failed requests.
 */
export class NetworkAnalyzer implements Analyzer {
  readonly id = "network";
  readonly description = "Finds slow server responses, duplicate and slow API calls, heavy scripts and failed requests in a HAR recording.";
  readonly requires = ["network"] as const;

  analyze(data: NormalizedPerformanceData): PerformanceFinding[] {
    return data.network.flatMap((har) => [
      ...slowDocument(har),
      ...duplicateRequests(har, data.sourceCode),
      ...thirdPartyActivity(har),
      ...slowApiCalls(har, data.sourceCode),
      ...heavyScripts(har),
      ...heavyPage(har),
      ...failedRequests(har),
    ]);
  }
}

function slowDocument(har: NetworkMetrics): PerformanceFinding[] {
  const doc = har.requests.find((r) => r.isDocument && r.waitMs !== undefined);
  if (!doc || doc.waitMs! <= T.ttfb.good) return [];
  const ttfb = doc.waitMs!;
  const severity: Severity = ttfb > T.ttfb.poor ? "high" : "medium";
  const rationale = ttfb > T.ttfb.poor
    ? `Document TTFB ${formatMs(ttfb)} exceeds the "poor" threshold of ${formatMs(T.ttfb.poor)} (${T.ttfb.source}).`
    : `Document TTFB ${formatMs(ttfb)} is between "good" (${formatMs(T.ttfb.good)}) and "poor" (${formatMs(T.ttfb.poor)}) (${T.ttfb.source}).`;
  return [
    finding(har, {
      id: "document-ttfb",
      title: `Slow server response for the page (TTFB ${formatMs(ttfb)})`,
      category: "network",
      severity,
      rationale,
      description: "The server took a long time to send the first byte of the HTML. Nothing can render until it arrives, so this delays FCP and LCP directly.",
      evidence: [`${doc.method} ${doc.url} → ${doc.status}: waited ${formatMs(ttfb)} for the first byte${doc.totalMs !== undefined ? `, ${formatMs(doc.totalMs)} in total` : ""}.`],
      requests: [doc],
      impact: "Every millisecond of TTFB is added to First Contentful Paint and Largest Contentful Paint.",
      recommendation: "Cache the page (static generation, ISR or a CDN), avoid slow data fetching before the first byte (parallelize or stream with Suspense), and check server region and cold starts.",
      fix: `// Next.js App Router: cache the page and revalidate in the background\nexport const revalidate = 60;`,
    }),
  ];
}

function duplicateRequests(har: NetworkMetrics, sources: SourceCodeAnalysis[]): PerformanceFinding[] {
  // Third-party repeats (analytics beacons, video embeds) are not the app's own calls: see thirdPartyActivity.
  const own = har.repeatedRequests.filter((r) => r.thirdParty !== true);
  const api = own.filter((r) => r.resourceType && API_TYPES.has(r.resourceType));
  const assets = own.filter((r) => !r.resourceType || !API_TYPES.has(r.resourceType));
  const out: PerformanceFinding[] = [];
  if (api.length) {
    const extra = api.reduce((n, r) => n + r.count - 1, 0);
    const linked = api.slice(0, MAX_ITEMS).map((r) => ({ r, sites: callSitesFor(r, sources) }));
    const sites = linked.flatMap((l) => l.sites);
    const single = api.length === 1 ? linked[0]! : undefined;
    const singleComponent = single?.sites.length === 1 ? (single.sites[0]!.component ?? single.sites[0]!.function) : undefined;
    out.push(
      finding(har, {
        id: "duplicate-api",
        title: single
          ? `${requestPath(single.r.url) ?? single.r.url} is fetched ${single.r.count} times in one page load${singleComponent ? ` (${singleComponent})` : ""}`
          : `${api.length} API request(s) are fetched more than once (${extra} extra call(s))`,
        category: "network",
        severity: "medium",
        rationale: `Rule: an identical fetch/xhr request to the page's own site${har.firstPartySite ? ` (${har.firstPartySite})` : ""} (same method and full URL) made 2+ times in one recording is medium. Third-party repeats are reported separately.`,
        description: "The same API call with the same URL and query was made several times during one page load. This usually means a component refetches on every render, or several components fetch the same data without a shared cache.",
        evidence: linked.flatMap(({ r, sites: s }) => [
          `${r.method} ${r.url} requested ${r.count} times.`,
          ...codeEvidence(s),
          ...(s.length ? [likelyRepeatCause(s, r.count)] : []),
        ]),
        requests: api.flatMap((r) => r.indexes.slice(0, 1).map((index) => ({ index, url: r.url }))),
        sites,
        impact: "Extra round trips compete with critical resources, load the backend, and can cause re-renders when each response arrives.",
        recommendation: sites.length
          ? `Fix the call site${sites.length > 1 ? "s" : ""} shown above: give the effect correct, stable dependencies, stop the component from remounting, or use a caching library (SWR, TanStack Query) so components share one request. Lifting the fetch to the server removes it from the page load entirely.`
          : "Check the useEffect that fetches this data (missing or unstable dependencies), lift the fetch to a parent or the server, or use a caching library (SWR, TanStack Query) so components share one request.",
        fix: `import useSWR from "swr";\nconst { data } = useSWR("/api/products", fetcher); // deduplicated across components`,
      }),
    );
  }
  if (assets.length) {
    out.push(
      finding(har, {
        id: "duplicate-assets",
        title: `${assets.length} resource(s) are downloaded more than once`,
        category: "network",
        severity: "low",
        rationale: "Rule: a non-API resource requested 2+ times with the same URL is low; it is often served from cache the second time.",
        description: "The same file was requested more than once during the recording.",
        evidence: assets.slice(0, MAX_ITEMS).map((r) => `${r.method} ${r.url} requested ${r.count} times.`),
        requests: assets.flatMap((r) => r.indexes.slice(0, 1).map((index) => ({ index, url: r.url }))),
        impact: "Repeated downloads waste bandwidth when they miss the cache.",
        recommendation: "Load each script or image once (check for duplicate <script> tags or components that remount), and serve static assets with long-lived Cache-Control headers.",
      }),
    );
  }
  return out;
}

function thirdPartyActivity(har: NetworkMetrics): PerformanceFinding[] {
  const third = har.requests.filter((r) => r.thirdParty === true);
  if (!third.length) return [];
  const repeats = har.repeatedRequests.filter((r) => r.thirdParty === true);
  const bytes = third.reduce((n, r) => n + (r.transferSizeBytes ?? 0), 0);
  if (!repeats.length && bytes <= T.thirdPartyBytes) return [];
  const bySite = new Map<string, { count: number; bytes: number }>();
  for (const r of third) {
    const host = hostOf(r.url);
    const entry = bySite.get(host) ?? { count: 0, bytes: 0 };
    entry.count += 1;
    entry.bytes += r.transferSizeBytes ?? 0;
    bySite.set(host, entry);
  }
  const top = [...bySite.entries()].sort((a, b) => b[1].bytes - a[1].bytes || b[1].count - a[1].count).slice(0, MAX_ITEMS);
  return [
    finding(har, {
      id: "third-party",
      title: `Third-party code made ${third.length} request(s) (${formatBytes(bytes)})${repeats.length ? `, ${repeats.reduce((n, r) => n + r.count - 1, 0)} repeated` : ""}`,
      category: "network",
      severity: "low",
      rationale: `Rule: third-party activity (sites other than ${har.firstPartySite ?? "the page's own site"}) is low when it repeats requests or transfers more than ${formatBytes(T.thirdPartyBytes)}. It is not the app's own code, but loading it later is in the app's control.`,
      description: `These requests come from embeds, analytics or other services, not from your own API${har.firstPartySite ? ` (${har.firstPartySite})` : ""}. Repeated calls such as telemetry beacons are normal for these services and are not a bug in your code.`,
      evidence: [
        ...top.map(([host, v]) => `${host}: ${v.count} request(s), ${formatBytes(v.bytes)}.`),
        ...repeats.slice(0, 3).map((r) => `${r.method} ${r.url} requested ${r.count} times (third-party).`),
      ],
      requests: third.slice(0, MAX_ITEMS),
      impact: "Third-party scripts and embeds compete with your own resources for bandwidth and main-thread time during load.",
      recommendation: "Load embeds only when needed (e.g. show a thumbnail and load the YouTube player on click), load analytics after the page is interactive (next/script strategy=\"lazyOnload\"), and remove services you no longer use.",
      fix: `// Video facade: render a thumbnail, load the iframe only after a click
const [play, setPlay] = useState(false);
return play ? <iframe src={\`https://www.youtube.com/embed/\${id}?autoplay=1\`} allow="autoplay" /> : <button onClick={() => setPlay(true)}><img src={\`https://i.ytimg.com/vi/\${id}/hqdefault.jpg\`} alt="Play video" /></button>;`,
    }),
  ];
}

function hostOf(url: string): string {
  try {
    return new URL(url.replace("?[REDACTED]", "")).host;
  } catch {
    return url;
  }
}

function slowApiCalls(har: NetworkMetrics, sources: SourceCodeAnalysis[]): PerformanceFinding[] {
  const slow = har.requests
    .filter((r) => r.thirdParty !== true && r.resourceType && API_TYPES.has(r.resourceType) && (r.totalMs ?? 0) > T.slowApiMs)
    .sort((a, b) => (b.totalMs ?? 0) - (a.totalMs ?? 0));
  if (!slow.length) return [];
  const linked = slow.slice(0, MAX_ITEMS).map((r) => ({ r, sites: callSitesFor(r, sources) }));
  const sites = linked.flatMap((l) => l.sites);
  return [
    finding(har, {
      id: "slow-api",
      title: `${slow.length} slow API call(s) (slowest ${formatMs(slow[0]!.totalMs!)})`,
      category: "network",
      severity: "medium",
      rationale: `Rule: fetch/xhr requests taking longer than ${formatMs(T.slowApiMs)} in the recording are medium.`,
      description: "These API calls took more than a second. If the page waits for them before showing content, users see spinners or empty sections.",
      evidence: linked.flatMap(({ r, sites: s }) => [
        `${r.method} ${r.url} → ${r.status}: ${formatMs(r.totalMs!)}${r.waitMs !== undefined ? ` (server wait ${formatMs(r.waitMs)})` : ""}.`,
        ...codeEvidence(s),
        ...(s.some((x) => x.inEffect) ? [`Requested from a client-side effect, so it starts only after the JavaScript has loaded and the component has rendered${r.startedAtMs !== undefined ? ` (started ${formatMs(r.startedAtMs)} into the recording)` : ""}.`] : []),
      ]),
      requests: slow.slice(0, MAX_ITEMS),
      sites,
      impact: "Content that depends on these calls appears late, and long waits on the main data can delay LCP when it is rendered client-side.",
      recommendation: "Speed up or cache the endpoint, start the request earlier (on the server, or in parallel instead of in sequence), and render a useful skeleton meanwhile.",
    }),
  ];
}

function heavyScripts(har: NetworkMetrics): PerformanceFinding[] {
  const big = har.requests
    .filter((r) => r.resourceType === "script" && (r.transferSizeBytes ?? 0) > T.largeScriptBytes)
    .sort((a, b) => (b.transferSizeBytes ?? 0) - (a.transferSizeBytes ?? 0));
  if (!big.length) return [];
  return [
    finding(har, {
      id: "large-scripts",
      title: `${big.length} large JavaScript file(s) over ${formatBytes(T.largeScriptBytes)}`,
      category: "javascript",
      severity: "medium",
      rationale: `Rule: a script transferring more than ${formatBytes(T.largeScriptBytes)} (compressed) is medium.`,
      description: "These scripts are large even after compression. They must be downloaded, parsed and executed, which blocks the main thread.",
      evidence: big.slice(0, MAX_ITEMS).map((r) => `${r.url}: ${formatBytes(r.transferSizeBytes!)} transferred.`),
      requests: big.slice(0, MAX_ITEMS),
      impact: "Large scripts increase Total Blocking Time and delay interactivity, especially on mid-range phones.",
      recommendation: "Find what is inside the chunk (a bundle analyzer), split heavy libraries out with next/dynamic or React.lazy, and replace large dependencies with lighter ones.",
    }),
  ];
}

function heavyPage(har: NetworkMetrics): PerformanceFinding[] {
  const total = har.totalTransferBytes;
  if (total === undefined || total <= T.heavyPageBytes) return [];
  const byType = new Map<string, number>();
  for (const r of har.requests) byType.set(r.resourceType ?? "other", (byType.get(r.resourceType ?? "other") ?? 0) + (r.transferSizeBytes ?? 0));
  const top = [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  return [
    finding(har, {
      id: "page-weight",
      title: `Heavy page: ${formatBytes(total)} transferred`,
      category: "network",
      severity: "low",
      rationale: `Rule: total transfer above ${formatBytes(T.heavyPageBytes)} is low; individual causes are reported separately.`,
      description: `The recording transferred ${formatBytes(total)} across ${har.requestCount} requests.`,
      evidence: [`${har.requestCount} requests, ${formatBytes(total)} transferred.`, `By type: ${top.map(([t, b]) => `${t} ${formatBytes(b)}`).join(", ")}.`],
      requests: [],
      impact: "Heavy pages load slowly on mobile networks and cost users data.",
      recommendation: "Start with the largest type above: compress and resize images, split JavaScript, and defer anything not needed for the first view.",
    }),
  ];
}

function failedRequests(har: NetworkMetrics): PerformanceFinding[] {
  const failed = har.requests.filter((r) => r.failed);
  if (!failed.length) return [];
  return [
    finding(har, {
      id: "failed-requests",
      title: `${failed.length} request(s) failed`,
      category: "network",
      severity: "low",
      rationale: "Rule: requests with HTTP status >= 400, or no response, are low; they waste a round trip but may be expected (e.g. blocked analytics).",
      description: "These requests returned an error or never got a response.",
      evidence: failed.slice(0, MAX_ITEMS).map((r) => `${r.method} ${r.url} → ${r.status === 0 ? "no response (blocked or aborted)" : r.status}.`),
      requests: failed.slice(0, MAX_ITEMS),
      impact: "Failed requests still cost a connection and time, and a missing resource may break part of the page.",
      recommendation: "Remove references to missing files, fix the failing endpoints, and drop scripts that are always blocked.",
    }),
  ];
}

interface FindingInput {
  id: string;
  title: string;
  category: PerformanceFinding["category"];
  severity: Severity;
  rationale: string;
  description: string;
  evidence: string[];
  requests: Pick<NetworkRequest, "index" | "url">[];
  /** Source lines that make these requests (when a project folder was uploaded too). */
  sites?: CallSite[];
  impact: string;
  recommendation: string;
  fix?: string;
}

function finding(har: NetworkMetrics, f: FindingInput): PerformanceFinding {
  const refs: EvidenceRef[] = f.requests.length
    ? f.requests.slice(0, MAX_ITEMS).map((r) => ({ fileId: har.fileId, source: "har" as const, path: `log.entries[${r.index}]`, resource: r.url }))
    : [{ fileId: har.fileId, source: "har" as const, path: "log.entries" }];
  const seen = new Set<string>();
  for (const s of f.sites ?? []) {
    const path = `${s.file}:${s.line}`;
    if (seen.has(path) || seen.size >= MAX_ITEMS) continue;
    seen.add(path);
    refs.push({ fileId: s.fileId, source: "source-code" as const, path });
  }
  return {
    id: `har-${f.id}-${har.fileId}`,
    title: f.title,
    category: f.category,
    severity: f.severity,
    confidence: RECORDING_CONFIDENCE,
    status: "confirmed",
    description: `${f.description} Measured in one HAR recording; timings vary with network and device.`,
    evidence: f.evidence,
    evidenceRefs: refs,
    impact: f.impact,
    recommendation: f.recommendation,
    suggestedFix: f.fix,
    severityRationale: f.rationale,
    dedupeKey: `har:${f.id}:${har.fileId}`,
    analyzerId: "network",
  };
}

/** Code locations for a request: each distinct call site, then the components that use it. */
function codeEvidence(sites: CallSite[]): string[] {
  const seen = new Set<string>();
  return sites
    .filter((s) => !seen.has(`${s.file}:${s.line}`) && seen.add(`${s.file}:${s.line}`))
    .slice(0, 2)
    .flatMap((s) => callSiteLines(s));
}
