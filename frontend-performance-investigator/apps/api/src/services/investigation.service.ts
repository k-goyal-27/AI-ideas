import { randomUUID } from "node:crypto";
import { buildCompactHandoffPrompt, buildHandoffPrompt, generateRecommendations, type LLMProvider } from "@afi/ai-engine";
import type { AnalysisEngine } from "@afi/analysis-engine";
import type { AdapterRegistry, UploadedFile } from "@afi/data-adapters";
import {
  type AiReportSection,
  type InvestigationReport,
  InvestigationReportSchema,
  type OptimizationPlanItem,
  type PerformanceFinding,
} from "@afi/shared-types";

export interface InvestigateOptions {
  useAI: boolean;
  projectName?: string;
}

/**
 * Orchestrates the pipeline: adapters → normalized data → rule-based analysis → optional AI
 * → validated InvestigationReport. Each stage is injected, so it can be swapped or tested alone.
 */
export class InvestigationService {
  constructor(
    private readonly adapters: AdapterRegistry,
    private readonly engine: AnalysisEngine,
    private readonly provider: LLMProvider | null,
  ) {}

  async investigate(files: UploadedFile[], options: InvestigateOptions): Promise<InvestigationReport> {
    const data = await this.adapters.process(files, { projectName: options.projectName });
    const analysis = this.engine.run(data);

    let ai: AiReportSection;
    let findings = analysis.findings;
    let aiPriority: { findingId: string; rationale: string }[] = [];

    if (!this.provider) {
      ai = { status: "disabled" };
    } else if (!options.useAI) {
      ai = { status: "not-requested", provider: this.provider.name, model: this.provider.model, isLocal: this.provider.isLocal };
    } else {
      const result = await generateRecommendations(this.provider, data, analysis.findings);
      ai = {
        status: result.status,
        provider: result.provider,
        model: result.model,
        isLocal: result.isLocal,
        summary: result.summary,
        notices: result.notices.length ? result.notices : undefined,
        error: result.error,
      };
      findings = analysis.findings.map((f) => {
        const enrichment = result.enrichments.get(f.id);
        return enrichment ? { ...f, ai: enrichment } : f;
      });
      aiPriority = result.priorityOrder;
    }

    const devBuild = data.lighthouse.some((l) => l.developmentBuild === true) || data.network.some((n) => n.devServer !== undefined);
    const disclaimers = buildDisclaimers(data.files, findings, ai, devBuild);
    // The handoff carries the same caveats the panel shows (minus the server-AI one), so the chat AI knows how far to trust the numbers.
    const notes = buildDisclaimers(data.files, findings, { status: "disabled" }, devBuild);
    const handoffInput = { data, findings: analysis.findings };
    const report: InvestigationReport = {
      schemaVersion: 1,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      data,
      analysis: { ...analysis, findings },
      ai,
      handoff:
        analysis.findings.length > 0
          ? {
              prompt: buildHandoffPrompt(handoffInput, { notes }),
              compactPrompt: buildCompactHandoffPrompt(handoffInput, notes),
            }
          : undefined,
      optimizationPlan: buildPlan(findings, aiPriority),
      disclaimers,
    };
    // The response contract is enforced on the way out as well as on the way in.
    return InvestigationReportSchema.parse(report);
  }
}

/** AI ordering is used where available; any findings it left out follow in rule-based order. */
export function buildPlan(
  findings: PerformanceFinding[],
  aiPriority: { findingId: string; rationale: string }[],
): OptimizationPlanItem[] {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const plan: OptimizationPlanItem[] = [];
  const used = new Set<string>();

  for (const p of aiPriority) {
    const f = byId.get(p.findingId);
    if (!f || used.has(f.id)) continue;
    used.add(f.id);
    plan.push({ rank: plan.length + 1, findingId: f.id, title: f.title, severity: f.severity, rationale: p.rationale, rationaleSource: "ai" });
  }
  for (const f of findings) {
    if (used.has(f.id)) continue;
    plan.push({
      rank: plan.length + 1,
      findingId: f.id,
      title: f.title,
      severity: f.severity,
      rationale: `${capitalize(f.severity)} severity, ${f.status}, confidence ${Math.round(f.confidence * 100)}%. ${f.severityRationale}`,
      rationaleSource: "rules",
    });
  }
  return plan;
}

function buildDisclaimers(
  files: InvestigationReport["data"]["files"],
  findings: PerformanceFinding[],
  ai: AiReportSection,
  devBuild: boolean,
): string[] {
  const out: string[] = [];
  if (devBuild) {
    out.push("The reports were recorded against a development build, so their metrics are not representative. Record them again against a production build (`npm run build && npm start`).");
  }
  if (files.some((f) => f.detectedFormat === "lighthouse" && f.status === "parsed")) {
    out.push("Lighthouse metrics come from a lab run under simulated conditions and can differ from real-user (field) data.");
  }
  if (findings.some((f) => f.category !== "core-web-vitals")) {
    out.push("Savings figures are estimates produced by the reporting tool, not guaranteed improvements.");
  }
  const notAnalyzed = files.filter((f) => f.status !== "parsed");
  if (notAnalyzed.length > 0) {
    out.push(`${notAnalyzed.length} file(s) were not analyzed; see each file's status for details.`);
  }
  if (ai.status === "completed") {
    out.push(
      `Explanations were generated by ${ai.provider} (${ai.model}${ai.isLocal ? ", running locally" : ""}) and checked against the evidence. Severity is decided by the rules engine. Review suggested code before applying it.`,
    );
  }
  if (findings.length === 0 && files.some((f) => f.status === "parsed")) {
    out.push("No rule thresholds were exceeded in the uploaded reports. That does not guarantee good performance for every user or device.");
  }
  return out;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
