import {
  classifySourcePath,
  type SourceBundle,
  SourceBundleSchema,
  type SourceCodeAnalysis,
  SOURCE_BUNDLE_FILE_SUFFIX,
  SOURCE_BUNDLE_KIND,
  SOURCE_LIMITS,
} from "@afi/shared-types";
import type { AdapterOutput, PerformanceDataAdapter, UploadedFile, ValidationResult } from "../core/adapter.js";
import { AdapterNotImplementedError } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";

/** Static analysis is injected so this package stays browser-safe (the scanner needs the TS compiler). */
export type SourceScanner = (
  files: { path: string; content: string }[],
  options: { skippedCount: number },
) => Omit<SourceCodeAnalysis, "fileId">;

/**
 * Developer-selected source code, packaged by the extension as a JSON "source bundle".
 * Every path is re-checked here against the same allow-list the extension uses; anything
 * outside it (node_modules, build output, .env, keys, path traversal) is dropped, never read.
 * Code is parsed, never executed.
 */
export class SourceBundleAdapter implements PerformanceDataAdapter {
  readonly id = "source-bundle";
  readonly source = "source-code" as const;
  readonly implemented: boolean;

  constructor(private readonly scanner?: SourceScanner) {
    this.implemented = Boolean(scanner);
  }

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".json")) return false;
    const json = readJson(file);
    return isRecord(json) && json.kind === SOURCE_BUNDLE_KIND;
  }

  validate(file: UploadedFile): ValidationResult {
    const result: ValidationResult = { valid: true, errors: [], warnings: [] };
    if (!file.name.toLowerCase().endsWith(SOURCE_BUNDLE_FILE_SUFFIX)) {
      result.warnings.push(`Source bundles are normally named *${SOURCE_BUNDLE_FILE_SUFFIX}.`);
    }
    const parsed = SourceBundleSchema.safeParse(readJson(file));
    if (!parsed.success) {
      result.valid = false;
      result.errors.push(...parsed.error.issues.slice(0, 5).map((i) => `Invalid source bundle at "${i.path.join(".")}": ${i.message}`));
      return result;
    }
    const { kept, rejected } = filterFiles(parsed.data);
    if (rejected > 0) result.warnings.push(`${rejected} file(s) were outside the allowed source paths and were ignored.`);
    if (kept.length === 0) {
      result.valid = false;
      result.errors.push("The bundle contains no analyzable source files (.js, .jsx, .ts, .tsx, package.json).");
    }
    if (!kept.some((f) => f.path === "package.json" || f.path.endsWith("/package.json"))) {
      result.warnings.push("No package.json found: select the project root so dependencies and the framework can be detected.");
    }
    return result;
  }

  async parse(file: UploadedFile): Promise<AdapterOutput> {
    if (!this.scanner) throw new AdapterNotImplementedError(this.id);
    const bundle = SourceBundleSchema.parse(readJson(file));
    const { kept, rejected } = filterFiles(bundle);
    const skippedCount = rejected + bundle.skipped.ignoredFiles + bundle.skipped.tooLarge;
    const scan = this.scanner(kept, { skippedCount });
    return {
      sourceCode: [{ fileId: file.id, ...scan }],
      project: {
        name: scan.projectName ?? bundle.rootName,
        framework: scan.framework,
        frameworkEvidence: scan.frameworkEvidence,
        toolVersions: scan.dependencies.next ? { next: scan.dependencies.next } : scan.dependencies.react ? { react: scan.dependencies.react } : {},
      },
    };
  }
}

function filterFiles(bundle: SourceBundle): { kept: SourceBundle["files"]; rejected: number } {
  let rejected = 0;
  let total = 0;
  const kept = bundle.files.filter((f) => {
    const ok = classifySourcePath(f.path).include && f.content.length <= SOURCE_LIMITS.maxFileBytes && total + f.content.length <= SOURCE_LIMITS.maxTotalBytes;
    if (ok) total += f.content.length;
    else rejected += 1;
    return ok;
  });
  return { kept, rejected };
}
