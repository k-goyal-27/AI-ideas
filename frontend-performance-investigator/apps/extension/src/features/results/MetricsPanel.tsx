import { formatBytes, formatMs, NETWORK_THRESHOLDS, rateMetric, thresholdsFor, type MetricThreshold, type Rating } from "@afi/analysis-engine";
import type { InvestigationReport, LighthouseMetrics, NetworkMetrics, SourceCodeAnalysis } from "@afi/shared-types";
import { Card, Chip, EmptyState, SectionTitle } from "../../components/ui";

const RATING_STYLE: Record<Rating, { tone: "good" | "warn" | "bad"; label: string }> = {
  good: { tone: "good", label: "Good" },
  "needs-improvement": { tone: "warn", label: "Needs improvement" },
  poor: { tone: "bad", label: "Poor" },
};

export function MetricsPanel({ report }: { report: InvestigationReport }) {
  const { data } = report;
  return (
    <div className="space-y-4">
      <div>
        <SectionTitle>Core Web Vitals (lab)</SectionTitle>
        {data.lighthouse.length === 0 ? (
          <EmptyState title="No Lighthouse report">Upload a Lighthouse JSON report to see lab metrics.</EmptyState>
        ) : (
          data.lighthouse.map((l) => <LighthouseCard key={l.fileId} metrics={l} />)
        )}
      </div>
      <div>
        <SectionTitle>Source code</SectionTitle>
        {data.sourceCode.length === 0 ? (
          <EmptyState title="No project folder selected">Select the project folder to locate problems in your code.</EmptyState>
        ) : (
          data.sourceCode.map((s) => <SourceCard key={s.fileId} source={s} />)
        )}
      </div>
      <Planned title="Bundle summary" what="webpack stats.json" />
      <div>
        <SectionTitle>Network (HAR)</SectionTitle>
        {data.network.length === 0 ? (
          <EmptyState title="No HAR file">
            In DevTools → Network, reload the page, then click ⬇ Export HAR and drop the file here. Headers, cookies and response bodies are never kept.
          </EmptyState>
        ) : (
          data.network.map((n) => <NetworkCard key={n.fileId} har={n} />)
        )}
      </div>
      <Planned title="React rendering summary" what="React DevTools profiler export" />
    </div>
  );
}

function LighthouseCard({ metrics }: { metrics: LighthouseMetrics }) {
  const thresholds = thresholdsFor(metrics.formFactor);
  return (
    <Card className="mb-2 p-3">
      <div className="mb-2 flex flex-wrap gap-1 text-[11px]">
        <Chip>Lighthouse {metrics.lighthouseVersion}</Chip>
        {metrics.formFactor && <Chip>{metrics.formFactor}</Chip>}
        {metrics.fetchTime && <Chip>{new Date(metrics.fetchTime).toLocaleString()}</Chip>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {thresholds.map((t) => <MetricTile key={t.key} t={t} value={metrics[t.key]} />)}
      </div>
      <div className="mt-3 space-y-1 text-[12px] text-muted">
        {metrics.unusedJavaScript?.estimatedSavingsBytes !== undefined && (
          <p>Unused JavaScript (Lighthouse estimate): {formatBytes(metrics.unusedJavaScript.estimatedSavingsBytes)}</p>
        )}
        {metrics.renderBlockingResources?.estimatedSavingsMs !== undefined && (
          <p>Render-blocking savings (Lighthouse estimate): {formatMs(metrics.renderBlockingResources.estimatedSavingsMs)}</p>
        )}
        {metrics.lcpElement?.selector && (
          <p>LCP element: <code className="font-mono text-text">{metrics.lcpElement.selector}</code></p>
        )}
      </div>
    </Card>
  );
}

function MetricTile({ t, value }: { t: MetricThreshold; value: number | undefined }) {
  if (value === undefined) {
    return (
      <div className="rounded-md border border-line bg-panel-2 p-2">
        <p className="text-[11px] text-muted">{t.shortName}</p>
        <p className="text-[15px] text-muted">—</p>
        <p className="text-[10.5px] text-muted">Not in report</p>
      </div>
    );
  }
  const rating = rateMetric(value, t);
  const display = t.unit === "ms" ? formatMs(value) : value.toFixed(3);
  return (
    <div className="rounded-md border border-line bg-panel-2 p-2" title={`${t.name}: good ≤ ${t.unit === "ms" ? formatMs(t.good) : t.good}, poor > ${t.unit === "ms" ? formatMs(t.poor) : t.poor}`}>
      <p className="text-[11px] text-muted">{t.shortName}</p>
      <p className="text-[15px] font-semibold">{display}</p>
      <Chip tone={RATING_STYLE[rating].tone}>{RATING_STYLE[rating].label}</Chip>
    </div>
  );
}

function SourceCard({ source }: { source: SourceCodeAnalysis }) {
  const heavy = [...new Set(source.heavyImports.filter((i) => i.runtime !== "server").map((i) => i.packageName))];
  const rows: [string, string][] = [
    ["Framework", `${source.framework === "nextjs" ? "Next.js" : source.framework === "react" ? "React" : "Unknown"}${source.nextRouter ? ` (${source.nextRouter} router)` : ""}`],
    ["Files analyzed", String(source.filesAnalyzed)],
    ["Large libraries imported", heavy.length ? heavy.join(", ") : "none from the known list"],
    ["Images in JSX", String(source.images.length)],
    ["Script tags in JSX", String(source.scripts.length)],
  ];
  return (
    <Card className="p-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {source.frameworkEvidence && <p className="mt-2 text-[11px] text-muted">{source.frameworkEvidence}</p>}
      {source.parseErrors.length > 0 && <p className="mt-1 text-[11px] text-sev-medium">{source.parseErrors.length} file(s) could not be parsed.</p>}
    </Card>
  );
}

function NetworkCard({ har }: { har: NetworkMetrics }) {
  const doc = har.requests.find((r) => r.isDocument);
  const ttfb = doc?.waitMs;
  const ttfbRating: Rating | undefined =
    ttfb === undefined ? undefined : ttfb <= NETWORK_THRESHOLDS.ttfb.good ? "good" : ttfb <= NETWORK_THRESHOLDS.ttfb.poor ? "needs-improvement" : "poor";
  // Dev-server tooling (error overlay, hot reload) is not the app's traffic.
  const appRequests = har.requests.filter((r) => !r.devTooling);
  const slowest = appRequests.filter((r) => r.totalMs !== undefined).sort((a, b) => b.totalMs! - a.totalMs!).slice(0, 5);
  const failed = appRequests.filter((r) => r.failed).length;
  const tiles: [string, string, Rating | undefined][] = [
    ["Requests", String(har.requestCount), undefined],
    ["Transferred", har.totalTransferBytes !== undefined ? formatBytes(har.totalTransferBytes) : "—", undefined],
    ["Document TTFB", ttfb !== undefined ? formatMs(ttfb) : "—", ttfbRating],
    ["Failed", String(failed), undefined],
  ];
  return (
    <Card className="mb-2 p-3">
      <div className="mb-2 flex flex-wrap gap-1 text-[11px]">
        <Chip>HAR</Chip>
        {har.creator && <Chip>{har.creator}</Chip>}
        {har.pageUrl && <Chip title={har.pageUrl}>{pathOf(har.pageUrl)}</Chip>}
        {har.firstPartySite && (
          <Chip
            tone="accent"
            title={har.firstPartySource === "most-requests"
              ? "The page load itself was not recorded, so your site was guessed from the requests. Reload with the Network panel open for an exact result."
              : "Requests to this site and its subdomains count as yours; everything else is third-party."}
          >
            Your site: {har.firstPartySite}{har.firstPartySource === "most-requests" ? " (guessed)" : ""}
          </Chip>
        )}
        {har.apiHosts?.map((host) => (
          <Chip key={host} tone="accent" title="Your code calls these paths, so requests to this host count as your API, not third-party.">
            Your API: {host}
          </Chip>
        ))}
      </div>
      {har.devServer && (
        <p className="mb-2 text-[11px] text-sev-medium">
          Recorded against a development server: {har.devServer.requestCount} dev-tooling request(s) are hidden below and excluded from the findings.
          {har.devServer.errorOverlayRequests > 0 && " The error overlay was active, so the page raised errors while recording."}
        </p>
      )}
      {ttfb === undefined && (
        <p className="mt-2 text-[11px] text-sev-medium">
          The page load itself is not in this recording, so TTFB is missing. Open the Network panel first, reload the page, then export.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {tiles.map(([label, value, rating]) => (
          <div key={label} className="rounded-md border border-line bg-panel-2 p-2">
            <p className="text-[11px] text-muted">{label}</p>
            <p className="text-[15px] font-semibold">{value}</p>
            {rating && <Chip tone={RATING_STYLE[rating].tone}>{RATING_STYLE[rating].label}</Chip>}
          </div>
        ))}
      </div>
      {slowest.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted">Slowest requests</p>
          <ul className="space-y-1 text-[12px]">
            {slowest.map((r) => (
              <li key={r.index} className="flex items-baseline gap-2">
                <span className="w-14 shrink-0 text-right tabular-nums">{formatMs(r.totalMs!)}</span>
                <span className="w-14 shrink-0 text-[11px] text-muted">{r.resourceType ?? "other"}</span>
                <code className="min-w-0 truncate font-mono text-[11px]" title={r.url}>{r.method !== "GET" ? `${r.method} ` : ""}{pathOf(r.url)}</code>
                {r.thirdParty && <ThirdPartyTag />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {har.repeatedRequests.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted">Requested more than once</p>
          <ul className="space-y-1 text-[12px]">
            {har.repeatedRequests.slice(0, 5).map((r) => (
              <li key={`${r.method} ${r.url}`} className="flex items-baseline gap-2">
                <span className="w-14 shrink-0 text-right tabular-nums text-sev-medium">{r.count}×</span>
                <span className="w-14 shrink-0 text-[11px] text-muted">{r.resourceType ?? "other"}</span>
                <code className="min-w-0 truncate font-mono text-[11px]" title={r.url}>{pathOf(r.url)}</code>
                {r.thirdParty && <ThirdPartyTag />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function ThirdPartyTag() {
  return (
    <span className="ml-auto shrink-0" title="Not your code: an embed, analytics or other external service">
      <Chip>3rd-party</Chip>
    </span>
  );
}

/** Short display form: path only for the page's own origin, host + path otherwise. */
function pathOf(url: string): string {
  try {
    const u = new URL(url.replace("?[REDACTED]", ""));
    return `${u.host}${u.pathname}${url.includes("?[REDACTED]") ? "?…" : ""}`;
  } catch {
    return url;
  }
}

function Planned({ title, what }: { title: string; what: string }) {
  return (
    <div>
      <SectionTitle>{title}</SectionTitle>
      <EmptyState title="Not available yet">Analysis of {what} is planned for the next phase. These files are already detected when uploaded.</EmptyState>
    </div>
  );
}
