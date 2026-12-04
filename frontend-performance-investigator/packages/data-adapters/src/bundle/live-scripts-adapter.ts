import { type BundleMetrics, LIVE_SCRIPTS_KIND, type LiveScript, LiveScriptsFileSchema, type LiveSource } from "@afi/shared-types";
import type { AdapterOutput, PerformanceDataAdapter, UploadedFile, ValidationResult } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";
import { redactSecrets, redactUrl, truncate } from "../core/redact.js";
import { cleanModuleName, installPathOf, packageOf } from "./packages.js";

const MAX_NAME_LENGTH = 200;
const TOP_MODULES = 15;
const TOP_PACKAGES = 15;
const TOP_FILES = 30;

/**
 * Script usage recorded by the extension's "Record this page" mode: every script the page ran,
 * how large it is as the browser ran it, and how much of it never executed during the recording.
 */
export class LiveScriptsAdapter implements PerformanceDataAdapter {
  readonly id = "afi-live-scripts";
  readonly source = "bundle" as const;
  readonly implemented = true;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".json")) return false;
    const json = readJson(file);
    return isRecord(json) && json.kind === LIVE_SCRIPTS_KIND;
  }

  validate(file: UploadedFile): ValidationResult {
    const parsed = LiveScriptsFileSchema.safeParse(readJson(file));
    if (!parsed.success) {
      return { valid: false, errors: [`Not a valid script recording: ${parsed.error.issues[0]?.message ?? "unknown error"}.`], warnings: [] };
    }
    if (parsed.data.scripts.length === 0) {
      return { valid: false, errors: ["The recording contains no scripts."], warnings: [] };
    }
    return { valid: true, errors: [], warnings: [] };
  }

  async parse(file: UploadedFile): Promise<AdapterOutput> {
    const rec = LiveScriptsFileSchema.parse(readJson(file));
    const scripts = rec.scripts;
    const files = scripts.filter((s) => s.kind !== "eval");
    const evalMode = scripts.some((s) => s.kind === "eval");

    // Modules: eval'd modules and single-module files (dev servers), or source-map sources of chunks.
    const modules: (LiveSource & { initial: boolean; chunk: string })[] = [];
    for (const s of scripts) {
      const chunk = shortUrl(s.url);
      if (s.sources?.length) s.sources.forEach((m) => modules.push({ ...m, initial: s.initial, chunk }));
      else if (s.module) modules.push({ ...s.module, initial: s.initial, chunk });
    }

    const packages = new Map<string, { size: number; unused: number; hasUnused: boolean; moduleCount: number; initial: boolean; paths: Set<string> }>();
    for (const m of modules) {
      const pkg = m.packageName ?? packageOf(m.name);
      if (!pkg) continue;
      const entry = packages.get(pkg) ?? { size: 0, unused: 0, hasUnused: false, moduleCount: 0, initial: false, paths: new Set<string>() };
      entry.size += m.sizeBytes;
      if (m.unusedBytes !== undefined) {
        entry.unused += m.unusedBytes;
        entry.hasUnused = true;
      }
      entry.moduleCount += 1;
      entry.initial ||= m.initial;
      const path = installPathOf(m.name);
      if (path) entry.paths.add(path);
      packages.set(pkg, entry);
    }

    // In webpack dev builds the chunk files only wrap eval'd modules, so usage is counted per module.
    const usageUnits = evalMode ? scripts.filter((s) => s.kind !== "file") : files;
    const withUsage = usageUnits.filter((s) => s.unusedBytes !== undefined);

    const notes: string[] = [];
    const developmentBuild = evalMode || scripts.some((s) => s.kind === "file" && s.module);
    if (developmentBuild) {
      notes.push("Recorded on a development server: code is not minified, so sizes are larger than in production. Unused-code percentages are still a good guide.");
    }
    const unmapped = files.filter((s) => s.kind === "file" && !s.sources?.length && !s.module);
    if (!evalMode && unmapped.length && modules.length === 0) {
      notes.push("The scripts have no source maps, so the packages inside them cannot be listed. For Next.js, set productionBrowserSourceMaps: true; for Vite, build.sourcemap: true.");
    }
    if (withUsage.length === 0) {
      notes.push("Unused code was not measured in this recording (recent Chrome versions do not let extensions read code coverage). Sizes and packages are complete.");
    }
    const mapErrors = files.filter((s) => s.sourceMapError).length;
    if (mapErrors) notes.push(`${mapErrors} source map(s) could not be loaded, so those files are not broken down into packages.`);

    const metrics: BundleMetrics = {
      fileId: file.id,
      source: "live-page",
      bundler: "Live recording",
      sizeKind: "executed",
      totalSizeBytes: undefined,
      totalJsBytes: sum(files.map((s) => s.sizeBytes)),
      initialJsBytes: sum(files.filter((s) => s.initial).map((s) => s.sizeBytes)),
      unusedJsBytes: withUsage.length ? sum(withUsage.map((s) => s.unusedBytes ?? 0)) : undefined,
      moduleCount: modules.length,
      notes,
      developmentBuild: developmentBuild || undefined,
      chunks: files
        .map((s) => ({ id: shortUrl(s.url), names: [fileName(s)], sizeBytes: s.sizeBytes, initial: s.initial, unusedBytes: evalMode && !s.module ? undefined : s.unusedBytes }))
        .sort((a, b) => b.sizeBytes - a.sizeBytes)
        .slice(0, TOP_FILES),
      largestModules: modules
        .sort((a, b) => b.sizeBytes - a.sizeBytes)
        .slice(0, TOP_MODULES)
        .map((m) => ({
          name: truncate(redactSecrets(cleanModuleName(m.name)), MAX_NAME_LENGTH),
          size: m.sizeBytes,
          packageName: m.packageName ?? packageOf(m.name),
          chunks: [m.chunk],
          unusedBytes: m.unusedBytes,
        })),
      largestPackages: [...packages]
        .map(([packageName, p]) => ({ packageName, size: p.size, moduleCount: p.moduleCount, initial: p.initial, unusedBytes: p.hasUnused ? p.unused : undefined }))
        .sort((a, b) => b.size - a.size)
        .slice(0, TOP_PACKAGES),
      duplicatePackages: [...packages]
        .filter(([, p]) => p.paths.size > 1)
        .map(([packageName, p]) => ({ packageName, installPaths: [...p.paths].sort() })),
    };
    return { bundle: [metrics] };
  }
}

function shortUrl(raw: string): string {
  return truncate(redactSecrets(redactUrl(raw)), MAX_NAME_LENGTH);
}

function fileName(s: LiveScript): string {
  if (s.kind === "inline") return "inline <script>";
  try {
    const path = new URL(s.url).pathname;
    return path.split("/").filter(Boolean).pop() ?? path;
  } catch {
    return s.url;
  }
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
