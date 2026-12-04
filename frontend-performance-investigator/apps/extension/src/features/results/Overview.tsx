import { SEVERITY_ORDER, type InvestigationReport } from "@afi/shared-types";
import { SOURCE_LABELS } from "../../services/file-detection";
import { Card, Chip, SectionTitle, SeverityBadge } from "../../components/ui";

const FRAMEWORK_LABEL = { nextjs: "Next.js", react: "React", unknown: "Not detected" } as const;

export function Overview({ report }: { report: InvestigationReport }) {
  const { data, analysis, ai } = report;
  const scores = data.lighthouse.filter((l) => l.performanceScore !== undefined);
  const total = analysis.findings.length;

  const devLighthouse = data.lighthouse.some((l) => l.developmentBuild);
  // Live recordings have no Lighthouse report: the dev server shows in the network, scripts or React build instead.
  const devRecording =
    !devLighthouse &&
    (data.network.some((n) => n.devServer) || data.bundle.some((b) => b.developmentBuild) || data.reactProfiler.some((r) => r.devBuild));
  /** Bundle caveats, shown under their file next to its validation messages. */
  const notesByFile = new Map(data.bundle.map((b) => [b.fileId, b.notes ?? []]));

  return (
    <div className="space-y-4">
      {(devLighthouse || devRecording) && (
        <div role="alert" data-testid="dev-build-warning" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-[12px] text-amber-200">
          <p className="font-semibold">⚠ {devLighthouse ? "This Lighthouse report is from a development build" : "This was recorded on a development server"}</p>
          <p className="mt-1">
            Dev servers (<code>npm run dev</code>) ship unminified code with debugging tools, so these numbers are much worse
            than what users get. Run <code>npm run build &amp;&amp; npm start</code>, {devLighthouse ? "record Lighthouse again, and analyze that report." : "record the page again, and analyze that recording."}
          </p>
        </div>
      )}
      <Card className="p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{data.project.name ?? "Untitled project"}</p>
            {data.project.url && <p className="truncate font-mono text-[11px] text-muted" title={data.project.url}>{data.project.url}</p>}
            <div className="mt-2 flex flex-wrap gap-1">
              <Chip tone="accent" title={data.project.frameworkEvidence}>{FRAMEWORK_LABEL[data.project.framework]}</Chip>
              {data.project.formFactor && <Chip>{data.project.formFactor}</Chip>}
              {Object.entries(data.project.toolVersions).map(([tool, v]) => <Chip key={tool}>{tool} {v}</Chip>)}
            </div>
          </div>
          {scores.map((l) => (
            <ScoreRing key={l.fileId} score={l.performanceScore!} />
          ))}
        </div>
      </Card>

      <div>
        <SectionTitle>Findings by severity</SectionTitle>
        <div className="grid grid-cols-4 gap-2">
          {SEVERITY_ORDER.map((s) => (
            <Card key={s} className="p-2 text-center">
              <p className="text-[18px] font-semibold">{analysis.severityCounts[s]}</p>
              <SeverityBadge severity={s} />
            </Card>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-muted">
          {total === 0 ? "No rule thresholds were exceeded." : `${total} finding${total === 1 ? "" : "s"} from ${analysis.analyzersRun.length} analyzer(s).`}
        </p>
      </div>

      {ai.status === "completed" && ai.summary && (
        <div>
          <SectionTitle aside={<Chip tone="accent">AI · {ai.provider}</Chip>}>Summary</SectionTitle>
          <Card className="p-3 leading-relaxed">{ai.summary}</Card>
        </div>
      )}
      <AiStatusNote report={report} />

      <div>
        <SectionTitle>Files analyzed</SectionTitle>
        <ul className="space-y-1.5">
          {data.files.map((f) => {
            const messages = [...new Set([...f.messages, ...(notesByFile.get(f.id) ?? [])])];
            return (
            <li key={f.id}>
              <Card className="px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[12px]">{f.name}</span>
                  <Chip tone={f.status === "parsed" ? "good" : f.status === "unsupported-yet" ? "warn" : "bad"}>
                    {f.detectedFormat ? `${SOURCE_LABELS[f.detectedFormat]} · ` : ""}{f.status}
                  </Chip>
                </div>
                {messages.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 text-[11.5px] text-muted">
                    {messages.map((m) => <li key={m}>{m}</li>)}
                  </ul>
                )}
              </Card>
            </li>
            );
          })}
        </ul>
      </div>

      {report.disclaimers.length > 0 && (
        <div className="text-[11px] text-muted">
          {report.disclaimers.map((d) => <p key={d} className="mt-1">ⓘ {d}</p>)}
        </div>
      )}
    </div>
  );
}

function AiStatusNote({ report }: { report: InvestigationReport }) {
  const { ai } = report;
  if (ai.status === "failed") {
    return <p className="rounded-md border border-sev-high/40 bg-sev-high/10 px-3 py-2 text-[12px]">AI explanations failed: {ai.error} Rule-based findings are unaffected.</p>;
  }
  if (ai.status === "completed" && ai.notices?.length) {
    return (
      <details className="rounded-md border border-line bg-panel px-3 py-2 text-[12px]">
        <summary className="cursor-pointer text-muted">{ai.notices.length} AI output(s) were discarded by guardrails</summary>
        <ul className="mt-1 list-disc pl-4 text-[11.5px] text-muted">{ai.notices.map((n) => <li key={n}>{n}</li>)}</ul>
      </details>
    );
  }
  return null;
}

function ScoreRing({ score }: { score: number }) {
  const color = score >= 90 ? "var(--color-good)" : score >= 50 ? "var(--color-sev-medium)" : "var(--color-sev-critical)";
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-14 w-14 shrink-0" title="Lighthouse performance score">
      <svg viewBox="0 0 48 48" className="h-full w-full -rotate-90">
        <circle cx="24" cy="24" r={r} fill="none" stroke="var(--color-line)" strokeWidth="4" />
        <circle cx="24" cy="24" r={r} fill="none" stroke={color} strokeWidth="4" strokeDasharray={`${(score / 100) * c} ${c}`} strokeLinecap="round" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[14px] font-semibold" style={{ color }}>{score}</span>
    </div>
  );
}
