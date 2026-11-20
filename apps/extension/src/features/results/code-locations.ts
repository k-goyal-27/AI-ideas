import type { PerformanceFinding } from "@afi/shared-types";

export interface CodeLocation {
  /** e.g. "src/components/Hero.tsx:7" */
  location: string;
  /** The line of code, when the evidence includes it. */
  snippet?: string;
}

// Evidence lines from the source analyzer look like: "src/a/B.tsx:12 (Component) → <code>"
const LOCATION_LINE = /^([\w@.[\]()$~+-]+(?:\/[\w@.[\]()$~+-]+)*\.(?:tsx?|jsx?|mjs|cjs)(?::\d+)?)(?:\s*\([^)]*\))?(?:\s*→\s*(.*))?$/;

/** File:line locations a finding points at, parsed from its evidence. */
export function codeLocations(finding: PerformanceFinding): CodeLocation[] {
  const out: CodeLocation[] = [];
  const seen = new Set<string>();
  for (const line of finding.evidence) {
    const m = line.trim().match(LOCATION_LINE);
    if (!m || seen.has(m[1]!)) continue;
    seen.add(m[1]!);
    out.push({ location: m[1]!, snippet: m[2]?.trim() || undefined });
  }
  if (out.length === 0 && finding.analyzerId === "source-code" && finding.sourceReference) {
    out.push({ location: finding.sourceReference });
  }
  return out;
}

/** True when the finding points into the developer's source code. */
export function isCodeFinding(finding: PerformanceFinding): boolean {
  return finding.analyzerId === "source-code" || codeLocations(finding).length > 0;
}
