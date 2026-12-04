import { formatBytes, formatMs, NETWORK_THRESHOLDS, rateMetric, thresholdsFor, type MetricThreshold, type Rating } from "@afi/analysis-engine";
import type { BundleMetrics, InvestigationReport, LighthouseMetrics, NetworkMetrics, ReactProfilerMetrics, SourceCodeAnalysis } from "@afi/shared-types";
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
      <div>
        <SectionTitle>Bundle summary</SectionTitle>
        {data.bundle.length === 0 ? (
          <EmptyState title="No bundle data">
            Use <strong>Record this page</strong> to measure it from the live page, or run <code className="font-mono text-text">npx webpack --json &gt; stats.json</code> (or webpack-bundle-analyzer with{" "}
            <code className="font-mono text-text">generateStatsFile: true</code>) on a production build and drop stats.json here.
          </EmptyState>
        ) : (
          data.bundle.map((b) => <BundleCard key={b.fileId} bundle={b} />)
        )}
      </div>
      <div>
        <SectionTitle>Network (HAR)</SectionTitle>
        {data.network.length === 0 ? (
          <EmptyState title="No network recording">
            Use <strong>Record this page</strong>, or in DevTools → Network, reload the page, then click ⬇ Export HAR and drop the file here. Headers, cookies and response bodies are never kept.
          </EmptyState>
        ) : (
          data.network.map((n) => <NetworkCard key={n.fileId} har={n} />)
        )}
      </div>
      <div>
        <SectionTitle>React rendering summary</SectionTitle>
        {data.reactProfiler.length === 0 ? (
          <EmptyState title="No React profile">
            Use <strong>Record this page</strong> to capture renders automatically, or in React DevTools → Profiler, record while you use the page, stop, then click ⬇ Save profile and drop the JSON here. Turn on
            "Record why each component rendered" in the Profiler settings to see render causes.
          </EmptyState>
        ) : (
          data.reactProfiler.map((p) => <ProfilerCard key={p.fileId} profile={p} />)
        )}
      </div>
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

/** A frame takes 16 ms at 60 fps: a commit longer than that is felt as jank. */
const FRAME_BUDGET_MS = 16;

function StatTiles({ tiles }: { tiles: [string, string, string?][] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {tiles.map(([label, value, hint]) => (
        <div key={label} className="rounded-md border border-line bg-panel-2 p-2" title={hint}>
          <p className="text-[11px] text-muted">{label}</p>
          <p className="text-[15px] font-semibold">{value}</p>
        </div>
      ))}
    </div>
  );
}

function ListTitle({ children }: { children: string }) {
  return <p className="mb-1 text-[11px] uppercase tracking-wide text-muted">{children}</p>;
}

function BundleCard({ bundle }: { bundle: BundleMetrics }) {
  const live = bundle.source === "live-page";
  const initialChunks = bundle.chunks.filter((c) => c.initial).length;
  const unusedShare = bundle.unusedJsBytes !== undefined && bundle.totalJsBytes ? bundle.unusedJsBytes / bundle.totalJsBytes : undefined;
  const tiles: [string, string, string?][] = live
    ? [
        ["Initial JS", bundle.initialJsBytes !== undefined ? formatBytes(bundle.initialJsBytes) : "—", "JavaScript the page ran before its load event, uncompressed."],
        ["All JS", bundle.totalJsBytes !== undefined ? formatBytes(bundle.totalJsBytes) : "—", "Every script the page ran while recording, uncompressed."],
        bundle.unusedJsBytes !== undefined
          ? [
              "Never ran",
              `${formatBytes(bundle.unusedJsBytes)}${unusedShare !== undefined ? ` (${Math.round(unusedShare * 100)}%)` : ""}`,
              "Downloaded and parsed, but not executed during the recording.",
            ]
          : ["Scripts", String(bundle.chunks.length)],
        ["Modules", String(bundle.moduleCount)],
      ]
    : [
        ["Initial JS", bundle.initialJsBytes !== undefined ? formatBytes(bundle.initialJsBytes) : "—", "Emitted JavaScript of the entry chunks: downloaded on first load (before gzip/brotli)."],
        ["All JS", bundle.totalJsBytes !== undefined ? formatBytes(bundle.totalJsBytes) : "—", "Emitted JavaScript of every chunk, including lazy ones (before gzip/brotli)."],
        ["Chunks", `${bundle.chunks.length}${initialChunks ? ` (${initialChunks} initial)` : ""}`],
        ["Modules", String(bundle.moduleCount)],
      ];
  return (
    <Card className="mb-2 p-3">
      <div className="mb-2 flex flex-wrap gap-1 text-[11px]">
        <Chip tone={live ? "accent" : "neutral"}>{bundle.bundler}{bundle.bundlerVersion ? ` ${bundle.bundlerVersion}` : ""}</Chip>
        {bundle.totalSizeBytes !== undefined && <Chip title="Every emitted file except source maps">All assets: {formatBytes(bundle.totalSizeBytes)}</Chip>}
      </div>
      {bundle.notes?.map((n) => <p key={n} className="mb-2 text-[11px] text-sev-medium">{n}</p>)}
      <StatTiles tiles={tiles} />
      {bundle.largestPackages.length > 0 && (
        <div className="mt-3">
          <ListTitle>Largest packages</ListTitle>
          <ul className="space-y-1 text-[12px]">
            {bundle.largestPackages.slice(0, 8).map((p) => (
              <li key={p.packageName} className="flex items-baseline gap-2">
                <span className="w-16 shrink-0 text-right tabular-nums">{formatBytes(p.size)}</span>
                <code className="min-w-0 truncate font-mono text-[11px]" title={`${p.moduleCount} module(s)`}>{p.packageName}</code>
                <span className="ml-auto flex shrink-0 gap-1">
                  {p.unusedBytes !== undefined && p.size > 0 && <UnusedTag unused={p.unusedBytes} size={p.size} />}
                  {p.initial ? <Chip tone="warn" title="Loaded with the page: part of the first download">initial</Chip> : <Chip title="Loaded later, on demand">lazy</Chip>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {bundle.duplicatePackages.length > 0 && (
        <div className="mt-3">
          <ListTitle>Bundled more than once</ListTitle>
          <ul className="space-y-1 text-[12px]">
            {bundle.duplicatePackages.slice(0, 5).map((d) => (
              <li key={d.packageName}>
                <span className="text-sev-medium tabular-nums">{d.installPaths.length}×</span>{" "}
                <code className="font-mono text-[11px]">{d.packageName}</code>
                <p className="truncate pl-5 font-mono text-[10.5px] text-muted" title={d.installPaths.join("\n")}>{d.installPaths.join(" · ")}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {bundle.largestModules.length > 0 && (
        <div className="mt-3">
          <ListTitle>Largest modules</ListTitle>
          <ul className="space-y-1 text-[12px]">
            {bundle.largestModules.slice(0, 5).map((m) => (
              <li key={`${m.name}-${m.chunks[0] ?? ""}`} className="flex items-baseline gap-2">
                <span className="w-16 shrink-0 text-right tabular-nums">{formatBytes(m.size)}</span>
                <code className="min-w-0 truncate font-mono text-[11px]" title={m.name}>{m.name.replace(/^\.\//, "")}</code>
                {m.unusedBytes !== undefined && m.size > 0 && <span className="ml-auto shrink-0"><UnusedTag unused={m.unusedBytes} size={m.size} /></span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {live && bundle.largestPackages.length === 0 && bundle.chunks.length > 0 && (
        <div className="mt-3">
          <ListTitle>Largest scripts</ListTitle>
          <ul className="space-y-1 text-[12px]">
            {bundle.chunks.slice(0, 5).map((c) => (
              <li key={c.id} className="flex items-baseline gap-2">
                <span className="w-16 shrink-0 text-right tabular-nums">{formatBytes(c.sizeBytes)}</span>
                <code className="min-w-0 truncate font-mono text-[11px]" title={c.id}>{c.names[0] ?? c.id}</code>
                {c.unusedBytes !== undefined && c.sizeBytes > 0 && <span className="ml-auto shrink-0"><UnusedTag unused={c.unusedBytes} size={c.sizeBytes} /></span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-[11px] text-muted">
        {live
          ? `Sizes are the code as the browser ran it, before compression.${bundle.unusedJsBytes !== undefined ? " \"Unused\" is code that never ran while you were recording; some of it may run on other pages or interactions." : ""}`
          : "Package and module sizes are source sizes before minification, as webpack records them."}
      </p>
    </Card>
  );
}

function UnusedTag({ unused, size }: { unused: number; size: number }) {
  const pct = Math.round((unused / size) * 100);
  return (
    <Chip tone={pct >= 50 ? "warn" : "neutral"} title={`${formatBytes(unused)} never ran while recording`}>
      {pct}% unused
    </Chip>
  );
}

function ProfilerCard({ profile }: { profile: ReactProfilerMetrics }) {
  const live = profile.source === "live-page";
  const timed = profile.timingsAvailable !== false;
  const totalMs = profile.commits.reduce((a, c) => a + c.durationMs, 0);
  const slowest = profile.commits.reduce((a, c) => Math.max(a, c.durationMs), 0);
  const overBudget = profile.commits.filter((c) => c.durationMs > FRAME_BUDGET_MS).length;
  const renders = profile.commits.reduce((a, c) => a + (c.renderedComponents ?? 0), 0);
  const tiles: [string, string, string?][] = timed
    ? [
        ["Commits", String(profile.commitCount), "Each time React applied an update to the page"],
        ["Total render time", formatMs(totalMs)],
        ["Slowest commit", formatMs(slowest)],
        [`Commits over ${FRAME_BUDGET_MS} ms`, String(overBudget), "Longer than one frame at 60 fps: the page can stutter"],
      ]
    : [
        ["Commits", String(profile.commitCount), "Each time React applied an update to the page"],
        ["Component renders", String(renders)],
      ];
  return (
    <Card className="mb-2 p-3">
      <div className="mb-2 flex flex-wrap gap-1 text-[11px]">
        <Chip tone={live ? "accent" : "neutral"}>
          {live ? "Live recording" : "React DevTools"}
          {!live && profile.exportVersion !== undefined ? ` · v${profile.exportVersion}` : ""}
        </Chip>
        {profile.reactVersion && <Chip>React {profile.reactVersion}</Chip>}
        {profile.devBuild !== undefined && <Chip tone={profile.devBuild ? "warn" : "neutral"}>{profile.devBuild ? "development build" : "production build"}</Chip>}
        {!live && profile.rootNames.map((r, i) => <Chip key={`${r}-${i}`}>Root: {r}</Chip>)}
      </div>
      {!timed && (
        <p className="mb-2 text-[11px] text-sev-medium">
          This is a production build of React, which does not measure render times, so components are ranked by how often they rendered. Record
          on your dev server (e.g. <code className="font-mono">next dev</code>) to see timings.
        </p>
      )}
      {timed && profile.devBuild && (
        <p className="mb-2 text-[11px] text-muted">React renders slower in development builds; compare components with each other rather than with the frame budget.</p>
      )}
      {timed && overBudget > 0 && (
        <p className="mb-2 text-[11px] text-sev-medium">
          {overBudget} commit(s) took longer than a frame ({FRAME_BUDGET_MS} ms), which users notice as stutter. The components below are where that time went.
        </p>
      )}
      {profile.namesMinified && (
        <p className="mb-2 text-[11px] text-sev-medium">
          Component names are minified in this build, so they do not match your code. Record on your dev server to see real names.
        </p>
      )}
      {profile.droppedCommits ? <p className="mb-2 text-[11px] text-muted">The recording hit its size limit; {profile.droppedCommits} later commit(s) are not included.</p> : null}
      <StatTiles tiles={tiles} />
      {profile.components.length > 0 && (
        <div className="mt-3">
          <ListTitle>{timed ? "Slowest components (self time)" : "Most re-rendered components"}</ListTitle>
          <ul className="space-y-1.5 text-[12px]">
            {profile.components.slice(0, 8).map((c) => (
              <li key={c.name}>
                <div className="flex items-baseline gap-2">
                  <span className="w-14 shrink-0 text-right tabular-nums">{timed ? formatMs(c.selfDurationMs ?? 0) : `${c.renderCount}×`}</span>
                  <code className="min-w-0 truncate font-mono text-[11px]" title={c.name}>{c.name}</code>
                  <span className="ml-auto shrink-0 text-[11px] text-muted" title="Renders across all commits (instances × commits)">
                    {timed ? `${c.renderCount}× render` : "renders"}{c.instances && c.instances > 1 ? ` · ${c.instances} instances` : ""}
                  </span>
                </div>
                {c.renderReasons && <p className="truncate pl-16 text-[10.5px] text-muted" title={c.renderReasons.join("\n")}>{c.renderReasons.join(" · ")}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {profile.components.length === 0 && (
        <p className="mt-3 text-[11px] text-muted">Component names could not be read from this export, so only commit timings are shown.</p>
      )}
      {!profile.hasRenderReasons && profile.components.length > 0 && (
        <p className="mt-3 text-[11px] text-muted">
          Render causes were not recorded. Turn on "Record why each component rendered" in the Profiler settings and record again.
        </p>
      )}
    </Card>
  );
}
