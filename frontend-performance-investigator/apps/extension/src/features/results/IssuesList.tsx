import { SEVERITY_ORDER, type PerformanceFinding, type Severity } from "@afi/shared-types";
import { useState } from "react";
import { EmptyState } from "../../components/ui";
import { isCodeFinding } from "./code-locations";
import { FindingCard } from "./FindingCard";

export function IssuesList({ findings, focusId }: { findings: PerformanceFinding[]; focusId?: string | null }) {
  const [filter, setFilter] = useState<Severity | "all">("all");
  if (findings.length === 0) {
    return <EmptyState title="No issues found">None of the uploaded data exceeded a rule threshold.</EmptyState>;
  }
  const visible = filter === "all" ? findings : findings.filter((f) => f.severity === filter);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by severity">
        {(["all", ...SEVERITY_ORDER] as const).map((s) => {
          const count = s === "all" ? findings.length : findings.filter((f) => f.severity === s).length;
          return (
            <button
              key={s}
              type="button"
              aria-pressed={filter === s}
              onClick={() => setFilter(s)}
              disabled={count === 0}
              className={`rounded px-2 py-0.5 text-[11.5px] capitalize ring-1 disabled:opacity-40 ${filter === s ? "bg-accent/15 text-accent ring-accent/40" : "text-muted ring-line hover:text-text"}`}
            >
              {s} {count}
            </button>
          );
        })}
      </div>
      <Group
        title="Found in your code"
        hint="Linked to files and lines in the project folder you selected."
        findings={visible.filter(isCodeFinding)}
        focusId={focusId}
      />
      <Group
        title="Measured by Lighthouse"
        hint="Page-level numbers and opportunities from the Lighthouse report."
        findings={visible.filter((f) => !isCodeFinding(f))}
        focusId={focusId}
      />
    </div>
  );
}

function Group({ title, hint, findings, focusId }: { title: string; hint: string; findings: PerformanceFinding[]; focusId?: string | null }) {
  if (findings.length === 0) return null;
  return (
    <section className="space-y-2 pt-2">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title} · {findings.length}</p>
        <p className="text-[11.5px] text-muted">{hint}</p>
      </div>
      {findings.map((f) => (
        <div key={f.id} id={`finding-${f.id}`}>
          <FindingCard finding={f} defaultOpen={f.id === focusId} />
        </div>
      ))}
    </section>
  );
}
