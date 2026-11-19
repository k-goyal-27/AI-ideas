import type { PerformanceFinding } from "@afi/shared-types";
import { type AiFindingOutput, type AiOutput, AiOutputSchema } from "../schemas/ai-output.js";

export interface ValidationOutcome {
  /** Schema-level failure: nothing in the response is usable. */
  fatal: boolean;
  /** Only the entries that passed every guardrail. */
  output?: AiOutput;
  problems: string[];
}

/** Matches number-with-unit claims such as "1.2 s", "450ms", "120 KiB", "30%". */
const QUANTITY = /(\d+(?:\.\d+)?)\s?(ms|milliseconds?|s|secs?|seconds?|kib|kb|mib|mb|bytes|%)(?![a-z])/gi;
const CONFIRMED_CLAIM = /\b(?:is|was|has been|are|have been)\s+confirmed\b/i;

/** Strips a markdown code fence some models add even in JSON mode. */
export function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return JSON.parse(fenced ? fenced[1]! : trimmed);
}

/**
 * Collects every number in the payload sent to the model, plus common unit conversions
 * (ms→s, bytes→KiB/MiB, 0-1 ratios→%), so that numeric claims can be traced back to evidence.
 */
export function collectAllowedNumbers(payload: unknown): number[] {
  const text = JSON.stringify(payload);
  const base = [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  return base.flatMap((n) => [n, n / 1000, n / 1024, n / (1024 * 1024), n * 100]);
}

function isTraceable(value: number, allowed: number[]): boolean {
  return allowed.some((a) => Math.abs(a - value) <= Math.max(0.05, Math.abs(value) * 0.05));
}

export function findUntraceableQuantities(text: string, allowed: number[]): string[] {
  return [...text.matchAll(QUANTITY)].filter((m) => !isTraceable(Number(m[1]), allowed)).map((m) => m[0]);
}

/**
 * Validates an AI response against the schema and the guardrails:
 *  - every findingId must exist, and appear at most once
 *  - numeric claims must be traceable to the provided data (suggestedCode is exempt)
 *  - "potential" findings must not be described as confirmed
 * Entries that break a guardrail are dropped individually; the problems are returned
 * so the caller can ask the model to retry.
 */
export function validateAiOutput(raw: string, findings: PerformanceFinding[], promptPayload: unknown): ValidationOutcome {
  let json: unknown;
  try {
    json = extractJson(raw);
  } catch {
    return { fatal: true, problems: ["Response was not valid JSON."] };
  }
  const parsed = AiOutputSchema.safeParse(json);
  if (!parsed.success) {
    return {
      fatal: true,
      problems: parsed.error.issues.slice(0, 8).map((i) => `Schema error at "${i.path.join(".")}": ${i.message}`),
    };
  }

  const problems: string[] = [];
  const byId = new Map(findings.map((f) => [f.id, f]));
  const allowed = collectAllowedNumbers(promptPayload);
  const seen = new Set<string>();
  const accepted: AiFindingOutput[] = [];

  for (const entry of parsed.data.findings) {
    const finding = byId.get(entry.findingId);
    if (!finding) {
      problems.push(`Unknown findingId "${entry.findingId}"; use only the provided ids.`);
      continue;
    }
    if (seen.has(entry.findingId)) {
      problems.push(`Duplicate entry for findingId "${entry.findingId}".`);
      continue;
    }
    const prose = [entry.explanation, entry.whyItMatters, entry.userImpact, entry.recommendation].join("\n");
    const untraceable = findUntraceableQuantities(prose, allowed);
    if (untraceable.length > 0) {
      problems.push(`Finding "${entry.findingId}" contains numbers not present in the evidence (${untraceable.join(", ")}). Remove them or use only the provided measurements.`);
      continue;
    }
    if (finding.status === "potential" && CONFIRMED_CLAIM.test(prose)) {
      problems.push(`Finding "${entry.findingId}" is only a potential issue but was described as confirmed.`);
      continue;
    }
    seen.add(entry.findingId);
    accepted.push(entry);
  }

  for (const f of findings) {
    if (!seen.has(f.id) && !parsed.data.findings.some((e) => e.findingId === f.id)) {
      problems.push(`Missing explanation for findingId "${f.id}".`);
    }
  }

  const prioritySeen = new Set<string>();
  const priorityOrder = parsed.data.priorityOrder.filter((p) => {
    if (!byId.has(p.findingId) || prioritySeen.has(p.findingId)) {
      problems.push(`priorityOrder references an unknown or repeated findingId "${p.findingId}".`);
      return false;
    }
    const untraceable = findUntraceableQuantities(p.rationale, allowed);
    if (untraceable.length > 0) {
      problems.push(`priorityOrder rationale for "${p.findingId}" contains untraceable numbers (${untraceable.join(", ")}).`);
      return false;
    }
    prioritySeen.add(p.findingId);
    return true;
  });

  let summary = parsed.data.summary;
  const summaryUntraceable = findUntraceableQuantities(summary, allowed);
  if (summaryUntraceable.length > 0) {
    problems.push(`Summary contains numbers not present in the evidence (${summaryUntraceable.join(", ")}).`);
    summary = "";
  }

  return { fatal: false, problems, output: { summary, findings: accepted, priorityOrder } };
}
