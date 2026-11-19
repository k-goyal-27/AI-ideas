import type { PerformanceFinding } from "@afi/shared-types";
import { useState } from "react";
import { Card, Chip, CodeBlock, SeverityBadge } from "../../components/ui";

export function FindingCard({ finding, defaultOpen = false }: { finding: PerformanceFinding; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const { ai } = finding;

  return (
    <Card className="overflow-hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-panel-2">
        <SeverityBadge severity={finding.severity} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium leading-snug">{finding.title}</span>
          <span className="mt-1 flex flex-wrap gap-1">
            {finding.analyzerId === "source-code" && finding.sourceReference && (
              <Chip tone="accent" title="Location in your source code">
                <span className="max-w-[220px] truncate font-mono">{finding.sourceReference}</span>
              </Chip>
            )}
            <Chip>{finding.category}</Chip>
            <Chip tone={finding.status === "confirmed" ? "accent" : "warn"} title={finding.status === "potential" ? "Possible optimization opportunity; not verified with runtime evidence" : "Supported by measured evidence"}>
              {finding.status}
            </Chip>
            <Chip title="How strongly the evidence supports this finding">confidence {Math.round(finding.confidence * 100)}%</Chip>
            {ai && <Chip tone="accent">AI explained</Chip>}
          </span>
        </span>
        <span className="text-muted">{open ? "▾" : "▸"}</span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3 text-[12.5px] leading-relaxed">
          <p>{finding.description}</p>

          <Field label="Evidence">
            <ul className="list-disc space-y-0.5 pl-4 font-mono text-[11.5px] break-all">
              {finding.evidence.map((e) => <li key={e}>{e}</li>)}
            </ul>
          </Field>

          <Field label="Potential impact"><p>{finding.impact}</p></Field>
          <Field label="Recommended fix"><p>{finding.recommendation}</p></Field>
          {finding.suggestedFix && <CodeBlock code={finding.suggestedFix} label="Suggested pattern (rules engine)" />}

          {ai && (
            <div className="space-y-2 rounded-md border border-accent/30 bg-accent/5 p-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">AI explanation</p>
              <p>{ai.explanation}</p>
              <Field label="Why it matters"><p>{ai.whyItMatters}</p></Field>
              <Field label="User impact"><p>{ai.userImpact}</p></Field>
              <Field label="Recommendation"><p>{ai.recommendation}</p></Field>
              {ai.suggestedCode && <CodeBlock code={ai.suggestedCode} label="AI-suggested code (review before use)" />}
              {ai.severityOverride && (
                <p className="text-[12px]">
                  <span className="text-muted">AI suggests severity </span>
                  <SeverityBadge severity={ai.severityOverride.severity} />
                  <span className="text-muted">: {ai.severityOverride.reason} (The rules-engine severity is kept.)</span>
                </p>
              )}
            </div>
          )}

          <details className="text-[11.5px] text-muted">
            <summary className="cursor-pointer">Why this severity, and the evidence sources</summary>
            <p className="mt-1">{finding.severityRationale}</p>
            <ul className="mt-1 list-disc pl-4 font-mono break-all">
              {finding.evidenceRefs.map((r) => (
                <li key={`${r.fileId}${r.path}`}>{r.source}:{r.fileId} → {r.path}{r.resource ? ` (${r.resource})` : ""}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      {children}
    </div>
  );
}
