import type { InvestigationReport } from "@afi/shared-types";
import { Card, Chip, EmptyState, SeverityBadge } from "../../components/ui";

export function OptimizationPlan({ report, onSelect }: { report: InvestigationReport; onSelect: (findingId: string) => void }) {
  const { optimizationPlan } = report;
  if (optimizationPlan.length === 0) {
    return <EmptyState title="Nothing to prioritise">There are no findings to fix.</EmptyState>;
  }
  const byId = new Map(report.analysis.findings.map((f) => [f.id, f]));

  return (
    <div className="space-y-2">
      <p className="text-[12px] text-muted">
        Fix in this order. {report.ai.status === "completed" ? "The ordering combines AI reasoning with the rules engine's severity scores." : "The ordering comes from severity, evidence strength and confidence."}
      </p>
      <ol className="space-y-2">
        {optimizationPlan.map((item) => {
          const finding = byId.get(item.findingId);
          return (
            <li key={item.findingId}>
              <Card className="p-3">
                <div className="flex items-start gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-panel-2 text-[12px] font-semibold">{item.rank}</span>
                  <div className="min-w-0 flex-1">
                    <button type="button" className="text-left font-medium hover:text-accent" onClick={() => onSelect(item.findingId)}>{item.title}</button>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <SeverityBadge severity={item.severity} />
                      <Chip tone={item.rationaleSource === "ai" ? "accent" : "neutral"}>{item.rationaleSource === "ai" ? "AI rationale" : "Rule-based"}</Chip>
                      {finding?.sourceReference && <Chip title={finding.sourceReference}><span className="max-w-[180px] truncate font-mono">{finding.sourceReference}</span></Chip>}
                    </div>
                    <p className="mt-1.5 text-[12px] text-muted">{item.rationale}</p>
                  </div>
                </div>
              </Card>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
