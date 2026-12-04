import type { LiveScript, LiveSource } from "@afi/shared-types";

/*
 * Turns V8 coverage and source maps into per-script and per-module usage.
 * Offsets are JavaScript string indices (UTF-16 code units), as both V8 coverage and
 * source-map columns use them.
 */

export interface CoverageRange {
  startOffset: number;
  endOffset: number;
  count: number;
}
export interface FunctionCoverage {
  ranges: CoverageRange[];
}

/**
 * 1 for every character that never ran. With block coverage, a range with count 0 is code that was
 * not executed (a function never called, or a branch never taken); nested ranges refine outer ones,
 * and any range with count 0 marks its characters unused (the approach Lighthouse uses).
 */
export function unusedMask(length: number, functions: FunctionCoverage[]): Uint8Array {
  const mask = new Uint8Array(length);
  for (const fn of functions) {
    for (const r of fn.ranges) {
      if (r.count !== 0) continue;
      mask.fill(1, Math.max(0, r.startOffset), Math.min(length, r.endOffset));
    }
  }
  return mask;
}

export function countOnes(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i]!;
  return n;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Int8Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_INDEX[B64.charCodeAt(i)] = i;

/**
 * Decodes source-map v3 `mappings` into, per generated line, [generatedColumn, sourceIndex] pairs
 * (sourceIndex -1 for segments without a source). Only the two fields needed for attribution are kept.
 */
export function decodeMappings(mappings: string): [number, number][][] {
  const lines: [number, number][][] = [];
  let line: [number, number][] = [];
  let sourceIndex = 0;
  let i = 0;
  while (i <= mappings.length) {
    const ch = mappings[i];
    if (ch === ";" || ch === undefined) {
      lines.push(line);
      line = [];
      i++;
      if (ch === undefined) break;
      continue;
    }
    // One segment: up to 5 VLQ fields separated from the next segment by ',' or ';'.
    const fields: number[] = [];
    while (i < mappings.length && mappings[i] !== "," && mappings[i] !== ";") {
      let value = 0;
      let shift = 0;
      let digit: number;
      do {
        const code = mappings.charCodeAt(i++);
        digit = code < 128 ? B64_INDEX[code]! : -1;
        if (digit < 0) throw new Error("Invalid source map mappings");
        value += (digit & 31) << shift;
        shift += 5;
      } while (digit & 32);
      fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
    }
    if (mappings[i] === ",") i++;
    if (fields.length === 0) continue;
    // Generated column resets per line; the other fields are relative across the whole map.
    const prevCol = line.length ? line[line.length - 1]![0] : 0;
    const col = prevCol + fields[0]!;
    if (fields.length >= 4) {
      sourceIndex += fields[1]!;
      line.push([col, sourceIndex]);
    } else {
      line.push([col, -1]);
    }
  }
  return lines;
}

export interface SourceMapJson {
  version?: number;
  sources?: (string | null)[];
  sourceRoot?: string;
  mappings?: string;
  sections?: unknown[];
}

/**
 * Splits a script's characters between the sources its map names, and counts the unused ones per source.
 * Sizes are characters of generated (minified) code, which is what the browser downloads and parses.
 */
export function attributeToSources(scriptSource: string, map: SourceMapJson, mask?: Uint8Array): LiveSource[] {
  if (!map.mappings || !Array.isArray(map.sources)) return [];
  const lineStarts = [0];
  for (let i = 0; i < scriptSource.length; i++) if (scriptSource.charCodeAt(i) === 10) lineStarts.push(i + 1);
  // Prefix sums of the unused mask, so each range is counted in O(1).
  let prefix: Uint32Array | undefined;
  if (mask) {
    prefix = new Uint32Array(mask.length + 1);
    for (let i = 0; i < mask.length; i++) prefix[i + 1] = prefix[i]! + mask[i]!;
  }
  const size = new Float64Array(map.sources.length);
  const unused = new Float64Array(map.sources.length);
  const lines = decodeMappings(map.mappings);
  lines.forEach((segments, lineNo) => {
    const lineStart = lineStarts[lineNo];
    if (lineStart === undefined) return;
    const lineEnd = lineNo + 1 < lineStarts.length ? lineStarts[lineNo + 1]! - 1 : scriptSource.length;
    for (let s = 0; s < segments.length; s++) {
      const [col, src] = segments[s]!;
      if (src < 0 || src >= size.length) continue;
      const start = Math.min(lineStart + col, lineEnd);
      const end = s + 1 < segments.length ? Math.min(lineStart + segments[s + 1]![0], lineEnd) : lineEnd;
      if (end <= start) continue;
      size[src]! += end - start;
      if (prefix) unused[src]! += prefix[Math.min(end, prefix.length - 1)]! - prefix[Math.min(start, prefix.length - 1)]!;
    }
  });
  const out: LiveSource[] = [];
  map.sources.forEach((name, i) => {
    if (!name || size[i] === 0) return;
    out.push({ name: normalizeSourceName(name, map.sourceRoot), sizeBytes: size[i]!, unusedBytes: mask ? unused[i] : undefined });
  });
  return out;
}

/** `webpack://_N_E/./node_modules/x.js` → `./node_modules/x.js`; strips URL origins and `sourceRoot`. */
export function normalizeSourceName(name: string, sourceRoot?: string): string {
  let n = sourceRoot && !/^[a-z]+:/i.test(name) ? `${sourceRoot.replace(/\/$/, "")}/${name}` : name;
  n = n.replace(/^webpack(?:-internal)?:\/\/\/?/, "").replace(/^\([^)]*\)\//, "").replace(/^[^./(][^/]*\/(?=\.\.?\/)/, "");
  try {
    if (/^https?:\/\//.test(n)) n = new URL(n).pathname;
  } catch {
    // keep as is
  }
  return withoutLocalPath(n.replace(/\?.*$/, ""));
}

const PROJECT_DIRS = ["src", "app", "pages", "components", "lib", "packages", "apps"];

/**
 * Source maps often hold absolute or `../../..` paths that reveal the developer's home folder.
 * Keep `node_modules/...` from its first occurrence (pnpm's `.pnpm/<name>@<version>` stays, it tells
 * versions apart) and project files from their first well-known folder.
 */
export function withoutLocalPath(path: string): string {
  const p = path.replace(/\\/g, "/").replace(/^[a-z]:\//i, "/");
  const nm = p.indexOf("node_modules/");
  if (nm >= 0) return `./${p.slice(nm)}`;
  const parts = p.replace(/^(?:\.\.?\/)+/, "").replace(/^\/+/, "").split("/");
  const looksAbsolute = /^(?:\.\.\/|\/)/.test(p);
  if (!looksAbsolute) return p;
  const dir = parts.findIndex((seg) => PROJECT_DIRS.includes(seg));
  return `./${(dir >= 0 ? parts.slice(dir) : parts.slice(-2)).join("/")}`;
}

/**
 * When the script itself is a single module, its module name:
 * - webpack dev builds evaluate each module with `//# sourceURL=webpack-internal:///./src/x.tsx`
 * - Vite dev serves each module as its own file: `/src/App.tsx`, `/node_modules/.vite/deps/react-dom_client.js`
 */
export function moduleFromUrl(url: string): { kind: "eval" | "file"; module: LiveSource } | undefined {
  if (/^webpack(?:-internal)?:\/\//.test(url)) {
    return { kind: "eval", module: { name: normalizeSourceName(url), sizeBytes: 0 } };
  }
  let path: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    path = u.pathname;
  } catch {
    return undefined;
  }
  const viteDep = path.match(/\/node_modules\/\.vite\/deps\/([^/]+)\.m?js$/);
  if (viteDep) {
    // Vite flattens `react-dom/client` to `react-dom_client` and `@mui/material` to `@mui_material`.
    const flat = viteDep[1]!;
    const scoped = flat.startsWith("@");
    const parts = flat.replace(/^@/, "").split("_");
    const packageName = scoped ? `@${parts[0]}/${parts[1] ?? ""}` : parts[0]!;
    if (/^chunk-[A-Z0-9]+$/i.test(flat)) return { kind: "file", module: { name: `.vite/deps/${flat}.js (shared code of prebundled packages)`, sizeBytes: 0 } };
    return { kind: "file", module: { name: `./node_modules/${packageName}/${parts.slice(scoped ? 2 : 1).join("/") || "index"} (prebundled)`, sizeBytes: 0, packageName } };
  }
  // Vite serves source modules by path, with no bundling.
  if (/\.(?:[mc]?[jt]sx?|vue|svelte)$/.test(path) && /^\/(?:src|app|pages|components|lib|node_modules)\//.test(path) && !path.includes("/_next/")) {
    return { kind: "file", module: { name: `.${path}`, sizeBytes: 0 } };
  }
  return undefined;
}

export interface ParsedScript {
  scriptId: string;
  url: string;
  length: number;
  sourceMapURL?: string;
  /** Parsed before the page's load event. */
  initial: boolean;
  /** Inline <script> in the HTML (its URL is the page's). */
  inline: boolean;
}

/** One script's usage entry, before source maps are applied. */
export function toLiveScript(s: ParsedScript, mask: Uint8Array | undefined, transferBytes: number | undefined): LiveScript {
  const unusedBytes = mask ? countOnes(mask) : undefined;
  const asModule = s.inline ? undefined : moduleFromUrl(s.url);
  return {
    url: s.url,
    kind: s.inline ? "inline" : (asModule?.kind ?? "file"),
    sizeBytes: s.length,
    unusedBytes,
    transferBytes,
    initial: s.initial,
    module: asModule ? { ...asModule.module, sizeBytes: s.length, unusedBytes } : undefined,
  };
}
