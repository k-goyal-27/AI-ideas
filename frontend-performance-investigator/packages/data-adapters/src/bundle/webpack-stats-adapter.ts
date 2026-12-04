import type { BundleMetrics, BundleModule } from "@afi/shared-types";
import type { AdapterOutput, PerformanceDataAdapter, UploadedFile, ValidationResult } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";
import { redactSecrets, truncate } from "../core/redact.js";
import { cleanModuleName as cleanName, installPathOf, packageOf } from "./packages.js";

export { packageOf };

const MAX_NAME_LENGTH = 200;
const TOP_MODULES = 15;
const TOP_PACKAGES = 15;

type Json = Record<string, unknown>;

/**
 * Webpack `stats.json` (`webpack --json`, or webpack-bundle-analyzer with `generateStatsFile: true`).
 *
 * Multi-compiler stats (`children: [...]`, as Next.js and other multi-target builds produce) are
 * reduced to the compilation that targets the browser when it can be told apart, else the largest one.
 * Module sizes in stats.json are source sizes before minification; asset sizes are emitted sizes.
 */
export class WebpackStatsAdapter implements PerformanceDataAdapter {
  readonly id = "webpack-stats";
  readonly source = "bundle" as const;
  readonly implemented = true;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".json")) return false;
    const json = readJson(file);
    if (!isRecord(json) || "lighthouseVersion" in json) return false;
    const hasAssetsOrChunks = Array.isArray(json.assets) || Array.isArray(json.chunks);
    const looksLikeWebpack = typeof json.hash === "string" || typeof json.version === "string" || Array.isArray(json.modules);
    const multiCompiler = Array.isArray(json.children) && json.children.some((c) => isRecord(c) && (Array.isArray(c.assets) || Array.isArray(c.chunks)));
    return (hasAssetsOrChunks && looksLikeWebpack) || (multiCompiler && looksLikeWebpack);
  }

  validate(file: UploadedFile): ValidationResult {
    const result: ValidationResult = { valid: true, errors: [], warnings: [] };
    const json = readJson(file);
    if (!isRecord(json)) return { valid: false, errors: ["Not a webpack stats file."], warnings: [] };
    const stats = pickCompilation(json);
    const hasModules = collectModules(stats).length > 0;
    const hasAssets = asArray(stats.assets).length > 0;
    if (!hasModules && !hasAssets) {
      return {
        valid: false,
        errors: ["The stats file has no modules or assets. Generate it with `webpack --json > stats.json` (modules and assets must not be excluded)."],
        warnings: [],
      };
    }
    if (!hasModules) result.warnings.push("The stats file has no module list, so the largest modules and packages cannot be shown. Generate it with modules included.");
    if (json._simulated === true) result.warnings.push("This file is marked as simulated test data, not a real build.");
    if (stats.mode === "development") {
      result.warnings.push("This looks like a development build: sizes are not minified and not representative of production.");
    }
    return result;
  }

  async parse(file: UploadedFile): Promise<AdapterOutput> {
    const json = readJson(file) as Json;
    const stats = pickCompilation(json);

    const chunks = asArray(stats.chunks).filter(isRecord).map((c) => ({
      id: String(c.id ?? ""),
      names: asArray(c.names).filter((n): n is string => typeof n === "string"),
      sizeBytes: num(c.size) ?? 0,
      initial: typeof c.initial === "boolean" ? c.initial : typeof c.entry === "boolean" ? c.entry : undefined,
    }));
    const initialChunkIds = new Set(chunks.filter((c) => c.initial).map((c) => c.id));

    // Assets: emitted files. Source maps and build metadata are not downloaded by users.
    const assets = asArray(stats.assets)
      .filter(isRecord)
      .map((a) => ({ name: String(a.name ?? ""), size: num(a.size) ?? 0, chunks: asArray(a.chunks).map(String) }))
      .filter((a) => a.name && !/\.(map|LICENSE\.txt)$/i.test(stripQuery(a.name)) && !/\.(json|txt)$/i.test(stripQuery(a.name)));
    const isJs = (name: string) => /\.m?js$/i.test(stripQuery(name));
    const jsAssets = assets.filter((a) => isJs(a.name));

    const modules = collectModules(stats);
    const bundleModules: BundleModule[] = modules.map((m) => ({
      name: truncate(redactSecrets(cleanName(m.name)), MAX_NAME_LENGTH),
      size: m.size,
      packageName: packageOf(m.name),
      chunks: m.chunks,
    }));

    const packages = new Map<string, { size: number; moduleCount: number; initial: boolean; paths: Set<string> }>();
    for (const m of modules) {
      const pkg = packageOf(m.name);
      if (!pkg) continue;
      const entry = packages.get(pkg) ?? { size: 0, moduleCount: 0, initial: false, paths: new Set<string>() };
      entry.size += m.size;
      entry.moduleCount += 1;
      entry.initial ||= m.chunks.some((id) => initialChunkIds.has(id));
      const path = installPathOf(m.name);
      if (path) entry.paths.add(path);
      packages.set(pkg, entry);
    }

    const metrics: BundleMetrics = {
      fileId: file.id,
      bundler: "webpack",
      bundlerVersion: typeof stats.version === "string" ? stats.version : typeof json.version === "string" ? json.version : undefined,
      totalSizeBytes: assets.length ? sum(assets.map((a) => a.size)) : undefined,
      totalJsBytes: jsAssets.length ? sum(jsAssets.map((a) => a.size)) : undefined,
      initialJsBytes:
        jsAssets.length && initialChunkIds.size
          ? sum(jsAssets.filter((a) => a.chunks.some((id) => initialChunkIds.has(id))).map((a) => a.size))
          : undefined,
      moduleCount: modules.length,
      chunks: chunks.sort((a, b) => b.sizeBytes - a.sizeBytes),
      largestModules: bundleModules.sort((a, b) => b.size - a.size).slice(0, TOP_MODULES),
      largestPackages: [...packages]
        .map(([packageName, p]) => ({ packageName, size: p.size, moduleCount: p.moduleCount, initial: p.initial }))
        .sort((a, b) => b.size - a.size)
        .slice(0, TOP_PACKAGES),
      duplicatePackages: [...packages]
        .filter(([, p]) => p.paths.size > 1)
        .map(([packageName, p]) => ({ packageName, installPaths: [...p.paths].sort() })),
    };
    return { bundle: [metrics] };
  }
}

interface FlatModule {
  name: string;
  size: number;
  chunks: string[];
}

/**
 * Multi-compiler stats nest each compilation under `children`. Prefer the browser build
 * (named "client", or targeting "web"), else the one with the most assets.
 */
function pickCompilation(json: Json): Json {
  const own = asArray(json.assets).length > 0 || asArray(json.modules).length > 0 || asArray(json.chunks).length > 0;
  const children = asArray(json.children).filter(isRecord);
  if (own || children.length === 0) return json;
  const client = children.find((c) => typeof c.name === "string" && /client|browser|web/i.test(c.name));
  if (client) return client;
  return children.reduce((best, c) => (asArray(c.assets).length > asArray(best.assets).length ? c : best), children[0]!);
}

/**
 * Modules come either as a top-level list or nested in each chunk. A concatenated module
 * (`./src/index.js + 12 modules`) lists its parts in `modules`; the parts are used instead,
 * so packages hidden inside a concatenation are still counted.
 */
function collectModules(stats: Json): FlatModule[] {
  const byName = new Map<string, FlatModule>();
  const add = (m: Json, chunkIds: string[]) => {
    const nested = asArray(m.modules).filter(isRecord);
    const ids = asArray(m.chunks).length ? asArray(m.chunks).map(String) : chunkIds;
    if (nested.length) {
      nested.forEach((n) => add(n, ids));
      return;
    }
    const name = typeof m.name === "string" ? m.name : typeof m.identifier === "string" ? m.identifier : undefined;
    const size = num(m.size);
    if (!name || size === undefined) return;
    // webpack runtime and other generated modules have no source of their own.
    if (/^webpack\/runtime\//.test(name) || /^\(webpack\)/.test(name)) return;
    const existing = byName.get(name);
    if (existing) {
      for (const id of ids) if (!existing.chunks.includes(id)) existing.chunks.push(id);
    } else {
      byName.set(name, { name, size, chunks: [...ids] });
    }
  };

  const top = asArray(stats.modules).filter(isRecord);
  if (top.length) top.forEach((m) => add(m, []));
  else {
    for (const chunk of asArray(stats.chunks).filter(isRecord)) {
      const id = String(chunk.id ?? "");
      asArray(chunk.modules).filter(isRecord).forEach((m) => add(m, [id]));
    }
  }
  return [...byName.values()];
}

function stripQuery(name: string): string {
  return name.split("?")[0] ?? name;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
