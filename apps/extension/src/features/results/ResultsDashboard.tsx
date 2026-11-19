import type { InvestigationReport } from "@afi/shared-types";
import { useState } from "react";
import { Tabs } from "../../components/ui";
import { IssuesList } from "./IssuesList";
import { MetricsPanel } from "./MetricsPanel";
import { OptimizationPlan } from "./OptimizationPlan";
import { Overview } from "./Overview";

type Tab = "overview" | "metrics" | "issues" | "plan";

export function ResultsDashboard({ report }: { report: InvestigationReport }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [focusId, setFocusId] = useState<string | null>(null);

  const openFinding = (id: string) => {
    setFocusId(id);
    setTab("issues");
    requestAnimationFrame(() => document.getElementById(`finding-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="space-y-3">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "metrics", label: "Metrics" },
          { id: "issues", label: "Issues", count: report.analysis.findings.length },
          { id: "plan", label: "Plan" },
        ]}
      />
      {tab === "overview" && <Overview report={report} />}
      {tab === "metrics" && <MetricsPanel report={report} />}
      {tab === "issues" && <IssuesList key={focusId ?? "all"} findings={report.analysis.findings} focusId={focusId} />}
      {tab === "plan" && <OptimizationPlan report={report} onSelect={openFinding} />}
    </div>
  );
}
