import type { PerformanceFinding } from "@afi/shared-types";
import { SEVERITY_WEIGHT } from "../scoring/severity.js";

/**
 * Merges findings that share a dedupeKey, i.e. that describe the same underlying issue
 * (for example, from two reports of the same page). The most severe finding becomes the
 * primary one; the other findings' evidence is appended and confidence takes the maximum.
 */
export function dedupeFindings(findings: PerformanceFinding[]): PerformanceFinding[] {
  const groups = new Map<string, PerformanceFinding[]>();
  for (const f of findings) {
    const group = groups.get(f.dedupeKey);
    if (group) group.push(f);
    else groups.set(f.dedupeKey, [f]);
  }

  return [...groups.values()].map((group) => {
    if (group.length === 1) return group[0]!;
    const sorted = [...group].sort((a, b) => SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity]);
    const primary = sorted[0]!;
    const refKey = (r: PerformanceFinding["evidenceRefs"][number]) => `${r.fileId}|${r.path}|${r.resource ?? ""}`;
    const refs = new Map(group.flatMap((f) => f.evidenceRefs).map((r) => [refKey(r), r]));
    return {
      ...primary,
      confidence: Math.max(...group.map((f) => f.confidence)),
      status: group.some((f) => f.status === "confirmed") ? "confirmed" : "potential",
      evidence: [...new Set(group.flatMap((f) => f.evidence))],
      evidenceRefs: [...refs.values()],
      severityRationale: `${primary.severityRationale} (Merged ${group.length} findings describing the same issue; the most severe is used.)`,
    };
  });
}
