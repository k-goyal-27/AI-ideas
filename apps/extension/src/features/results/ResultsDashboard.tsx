import type { InvestigationReport } from "@afi/shared-types";
import { useState } from "react";
import { Tabs } from "../../components/ui";
import { AskAiMenu } from "./AskAiMenu";
import { isCodeFinding } from "./code-locations";
import { FindingCard } from "./FindingCard";
import { IssuesList } from "./IssuesList";
import { MetricsPanel } from "./MetricsPanel";
import { OptimizationPlan } from "./OptimizationPlan";
import { Overview } from "./Overview";

type Tab = "code" | "overview" | "metrics" | "issues" | "plan";

export function ResultsDashboard({
  report,
  aiTool,
  onAiToolChange,
}: {
  report: InvestigationReport;
  aiTool: string;
  onAiToolChange: (id: string) => void;
}) {
  const codeFindings = report.analysis.findings.filter(isCodeFinding);
  const [tab, setTab] = useState<Tab>(codeFindings.length > 0 ? "code" : "overview");
  const [focusId, setFocusId] = useState<string | null>(null);

  const openFinding = (id: string) => {
    setFocusId(id);
    setTab("issues");
    requestAnimationFrame(() => document.getElementById(`finding-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="space-y-3">
      {report.handoff && <AskAiMenu handoff={report.handoff} toolId={aiTool} onToolChange={onAiToolChange} />}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ...(codeFindings.length > 0 ? [{ id: "code" as const, label: "In your code", count: codeFindings.length }] : []),
          { id: "overview", label: "Overview" },
          { id: "metrics", label: "Metrics" },
          { id: "issues", label: "Issues", count: report.analysis.findings.length },
          { id: "plan", label: "Plan" },
        ]}
      />
      {tab === "code" && <CodeFindings findings={codeFindings} />}
      {tab === "overview" && <Overview report={report} />}
      {tab === "metrics" && <MetricsPanel report={report} />}
      {tab === "issues" && <IssuesList key={focusId ?? "all"} findings={report.analysis.findings} focusId={focusId} />}
      {tab === "plan" && <OptimizationPlan report={report} onSelect={openFinding} />}
    </div>
  );
}

function CodeFindings({ findings }: { findings: InvestigationReport["analysis"]["findings"] }) {
  return (
    <div className="space-y-2" data-testid="code-findings">
      <p className="text-[12px] text-muted">
        Problems traced to specific files and lines in your project, ranked by impact. <b className="text-text">Confirmed</b> means the
        Lighthouse measurement points to this code; <b className="text-text">potential</b> means it was found by reading the code only.
      </p>
      {findings.map((f) => (
        <FindingCard key={f.id} finding={f} />
      ))}
    </div>
  );
}
