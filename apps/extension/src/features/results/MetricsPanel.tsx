import { formatBytes, formatMs, rateMetric, thresholdsFor, type MetricThreshold, type Rating } from "@afi/analysis-engine";
import type { InvestigationReport, LighthouseMetrics } from "@afi/shared-types";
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
      <Planned title="Bundle summary" what="webpack stats.json" />
      <Planned title="Network summary" what="HAR file" />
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

function Planned({ title, what }: { title: string; what: string }) {
  return (
    <div>
      <SectionTitle>{title}</SectionTitle>
      <EmptyState title="Not available yet">Analysis of {what} is planned for the next phase. These files are already detected when uploaded.</EmptyState>
    </div>
  );
}
