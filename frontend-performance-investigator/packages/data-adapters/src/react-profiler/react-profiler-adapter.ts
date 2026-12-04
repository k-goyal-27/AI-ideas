import { LiveReactInfoSchema, type ReactProfilerMetrics } from "@afi/shared-types";
import type { AdapterOutput, PerformanceDataAdapter, UploadedFile, ValidationResult } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";
import { truncate } from "../core/redact.js";

const SUPPORTED_VERSION = 5;
const MAX_NAME_LENGTH = 120;
const TOP_COMPONENTS = 25;
const MAX_REASONS = 4;

type Json = Record<string, unknown>;

/**
 * React DevTools profiler export ("Save profile…" in the Profiler tab), format version 5.
 *
 * Per-commit durations come from `commitData`. Component names come from the snapshot of the tree
 * taken when profiling started, plus the `operations` log for components mounted while recording.
 * Render reasons are only present when "Record why each component rendered" was turned on.
 */
export class ReactProfilerAdapter implements PerformanceDataAdapter {
  readonly id = "react-devtools-profile";
  readonly source = "react-profiler" as const;
  readonly implemented = true;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".json")) return false;
    const json = readJson(file);
    return isRecord(json) && Array.isArray(json.dataForRoots);
  }

  validate(file: UploadedFile): ValidationResult {
    const result: ValidationResult = { valid: true, errors: [], warnings: [] };
    const json = readJson(file);
    if (!isRecord(json) || !Array.isArray(json.dataForRoots)) {
      return { valid: false, errors: ["Not a React DevTools profiler export: dataForRoots is missing."], warnings: [] };
    }
    if (typeof json.version === "number" && json.version !== SUPPORTED_VERSION) {
      return {
        valid: false,
        errors: [`Profiler export version ${json.version} is not supported (expected ${SUPPORTED_VERSION}). Export again with a current React DevTools.`],
        warnings: [],
      };
    }
    if (json.version === undefined) result.warnings.push(`The export has no version; reading it as version ${SUPPORTED_VERSION}.`);
    const commits = json.dataForRoots.filter(isRecord).reduce((n, r) => n + (Array.isArray(r.commitData) ? r.commitData.length : 0), 0);
    if (commits === 0) {
      return { valid: false, errors: ["The profile contains no commits. Start recording in the React DevTools Profiler, interact with the page, then stop and save."], warnings: [] };
    }
    if (json._simulated === true) result.warnings.push("This file is marked as simulated test data, not a real recording.");
    if (json._afi !== undefined && !LiveReactInfoSchema.safeParse(json._afi).success) result.warnings.push("The recording's metadata is malformed and was ignored.");
    return result;
  }

  async parse(file: UploadedFile): Promise<AdapterOutput> {
    const json = readJson(file) as Json;
    const roots = (json.dataForRoots as unknown[]).filter(isRecord);

    const commits: ReactProfilerMetrics["commits"] = [];
    const byName = new Map<string, Aggregate>();
    let hasRenderReasons = false;
    let commitIndex = 0;

    for (const root of roots) {
      const names = fiberNames(root);
      for (const raw of asArray(root.commitData).filter(isRecord)) {
        const actual = pairs(raw.fiberActualDurations);
        const self = new Map(pairs(raw.fiberSelfDurations));
        const changes = asArray(raw.changeDescriptions);
        if (changes.length) hasRenderReasons = true;
        const reasons = new Map(changes.filter((c): c is [number, unknown] => Array.isArray(c) && typeof c[0] === "number").map(([id, d]) => [id, d]));

        let rendered = 0;
        for (const [id, duration] of actual) {
          const name = names.get(id);
          // Roots and host components are not useful to report on their own.
          if (name === undefined) continue;
          rendered += 1;
          const agg = byName.get(name) ?? newAggregate();
          agg.fibers.add(id);
          agg.renderCount += 1;
          agg.total += duration;
          agg.self += self.get(id) ?? 0;
          agg.max = Math.max(agg.max, duration);
          for (const reason of describeChange(reasons.get(id))) agg.reasons.set(reason, (agg.reasons.get(reason) ?? 0) + 1);
          byName.set(name, agg);
        }

        commits.push({
          index: commitIndex++,
          durationMs: round(num(raw.duration) ?? 0),
          timestampMs: num(raw.timestamp),
          renderedComponents: rendered,
        });
      }
    }

    const allNames = [...byName.keys()];
    const shortNames = allNames.filter((n) => n.length <= 2 || n === "Anonymous").length;
    const namesMinified = allNames.length >= 3 && shortNames / allNames.length > 0.5;

    const components: ReactProfilerMetrics["components"] = [...byName]
      .map(([name, a]) => ({
        name,
        instances: a.fibers.size,
        renderCount: a.renderCount,
        totalDurationMs: round(a.total),
        selfDurationMs: round(a.self),
        maxDurationMs: round(a.max),
        renderReasons: a.reasons.size
          ? [...a.reasons].sort((x, y) => y[1] - x[1]).slice(0, MAX_REASONS).map(([r, n]) => `${r} (${n}×)`)
          : undefined,
      }))
      .sort((a, b) => b.selfDurationMs - a.selfDurationMs || b.renderCount - a.renderCount)
      .slice(0, TOP_COMPONENTS);

    const live = LiveReactInfoSchema.safeParse(json._afi);
    const info = live.success ? live.data : undefined;
    const metrics: ReactProfilerMetrics = {
      fileId: file.id,
      exportVersion: typeof json.version === "number" ? json.version : undefined,
      source: info ? "live-page" : "react-devtools",
      reactVersion: info?.reactVersion ? truncate(info.reactVersion, 40) : undefined,
      devBuild: info?.devBuild,
      timingsAvailable: info ? info.timingsAvailable : true,
      droppedCommits: info?.droppedCommits || undefined,
      namesMinified: namesMinified || undefined,
      rootNames: roots.map((r) => (typeof r.displayName === "string" ? truncate(r.displayName, MAX_NAME_LENGTH) : "Root")),
      commitCount: commits.length,
      commits,
      components,
      hasRenderReasons,
    };
    return { reactProfiler: [metrics] };
  }
}

interface Aggregate {
  fibers: Set<number>;
  renderCount: number;
  total: number;
  self: number;
  max: number;
  reasons: Map<string, number>;
}

function newAggregate(): Aggregate {
  return { fibers: new Set(), renderCount: 0, total: 0, self: 0, max: 0, reasons: new Map() };
}

/** Turns one `changeDescriptions` entry into short reasons such as `props: items, onSelect`. */
function describeChange(change: unknown): string[] {
  if (!isRecord(change)) return [];
  if (change.isFirstMount === true) return ["first mount"];
  const reasons: string[] = [];
  const props = asArray(change.props).filter((p): p is string => typeof p === "string");
  if (props.length) reasons.push(`props: ${truncate(props.slice(0, 4).join(", "), 80)}`);
  const state = asArray(change.state).filter((p): p is string => typeof p === "string");
  if (state.length || change.state === true) reasons.push("state changed");
  if (asArray(change.hooks).length || change.didHooksChange === true) {
    const hooks = asArray(change.hooks).filter((h): h is number => typeof h === "number");
    reasons.push(hooks.length ? `hook ${hooks.slice(0, 4).map((h) => `#${h + 1}`).join(", ")} changed` : "hooks changed");
  }
  if (change.context === true || asArray(change.context).length) reasons.push("context changed");
  if (reasons.length === 0) reasons.push("parent rendered");
  return reasons;
}

/**
 * Display names by fiber id. Roots (element type 11) are left out.
 * The snapshot covers the tree when recording started; ADD operations cover later mounts.
 */
function fiberNames(root: Json): Map<number, string> {
  const names = new Map<number, string>();
  for (const entry of asArray(root.snapshots)) {
    if (!Array.isArray(entry) || typeof entry[0] !== "number" || !isRecord(entry[1])) continue;
    const node = entry[1];
    if (node.type === ELEMENT_TYPE_ROOT) continue;
    if (typeof node.displayName === "string" && node.displayName) names.set(entry[0], cleanName(node.displayName, node.hocDisplayNames));
  }
  const ops = asArray(root.operations).filter((o): o is number[] => Array.isArray(o) && o.every((n) => typeof n === "number"));
  for (const [id, name] of decodeAdds(ops)) if (!names.has(id)) names.set(id, name);
  return names;
}

const ELEMENT_TYPE_ROOT = 11;
const OP_ADD = 1;
const OP_REMOVE = 2;
const OP_REORDER = 3;
const OP_UPDATE_BASE_DURATION = 4;
const OP_UPDATE_ERRORS = 5;
const OP_REMOVE_ROOT = 6;
const OP_SET_SUBTREE_MODE = 7;

/**
 * The layout of an ADD operation changed across React DevTools releases while the export version
 * stayed 5: roots carry 2 or 4 extra fields, other elements 4 or 5. Each layout is tried and the one
 * that decodes the most operations wins. Decoding of a commit stops at the first operation it does
 * not understand, so an unknown layout costs names, never wrong ones from misaligned reads.
 */
const LAYOUTS = [
  { rootExtra: 4, elementExtra: 4 },
  { rootExtra: 4, elementExtra: 5 },
  { rootExtra: 2, elementExtra: 4 },
];

function decodeAdds(commits: number[][]): Map<number, string> {
  let best = { decoded: -1, names: new Map<number, string>() };
  for (const layout of LAYOUTS) {
    const names = new Map<number, string>();
    let decoded = 0;
    for (const ops of commits) decoded += decodeCommit(ops, layout, names);
    if (decoded > best.decoded) best = { decoded, names };
  }
  return best.names;
}

function decodeCommit(ops: number[], layout: (typeof LAYOUTS)[number], names: Map<number, string>): number {
  // [rendererID, rootID, stringTableSize, ...(length, ...charCodes), ...operations]
  let i = 2;
  const tableSize = ops[i++];
  if (tableSize === undefined) return 0;
  const strings: string[] = [];
  const tableEnd = i + tableSize;
  while (i < tableEnd) {
    const len = ops[i++]!;
    if (len < 0 || i + len > tableEnd) return 0;
    strings.push(String.fromCodePoint(...ops.slice(i, i + len)));
    i += len;
  }
  const str = (id: number) => (id === 0 ? null : strings[id - 1]);

  let decoded = 0;
  while (i < ops.length) {
    const op = ops[i]!;
    switch (op) {
      case OP_ADD: {
        const id = ops[i + 1]!;
        const type = ops[i + 2]!;
        if (type === ELEMENT_TYPE_ROOT) {
          i += 3 + layout.rootExtra;
        } else {
          const nameId = ops[i + 5];
          if (nameId === undefined || (nameId !== 0 && str(nameId) === undefined)) return decoded;
          const name = str(nameId);
          if (name) names.set(id, cleanName(name));
          i += 3 + layout.elementExtra;
        }
        break;
      }
      case OP_REMOVE:
        i += 2 + (ops[i + 1] ?? 0);
        break;
      case OP_REORDER:
        i += 3 + (ops[i + 2] ?? 0);
        break;
      case OP_UPDATE_BASE_DURATION:
        i += 3;
        break;
      case OP_UPDATE_ERRORS:
        i += 4;
        break;
      case OP_REMOVE_ROOT:
        i += 1;
        break;
      case OP_SET_SUBTREE_MODE:
        i += 3;
        break;
      default:
        return decoded;
    }
    decoded += 1;
  }
  return decoded;
}

function cleanName(name: string, hocs?: unknown): string {
  const hocList = asArray(hocs).filter((h): h is string => typeof h === "string");
  const label = hocList.length ? `${name} [${hocList.join(", ")}]` : name;
  return truncate(label, MAX_NAME_LENGTH);
}

/** `[[fiberId, ms], …]` → typed pairs, skipping malformed entries. */
function pairs(value: unknown): [number, number][] {
  return asArray(value).filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number" && p[1] >= 0);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}
