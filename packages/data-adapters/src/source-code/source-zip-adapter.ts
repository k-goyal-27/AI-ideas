import { DetectionOnlyAdapter } from "../core/detection-only-adapter.js";
import type { UploadedFile } from "../core/adapter.js";
import { hasExtension, isZip } from "../core/file-utils.js";

/**
 * A ZIP of developer-selected source files. Detection only for now.
 * Planned: entry filtering (node_modules, .next, dist, build, .git, .env, keys),
 * path-traversal checks, size limits, and AST analysis with the TypeScript compiler API.
 * Uploaded code is never executed.
 */
export class SourceZipAdapter extends DetectionOnlyAdapter {
  readonly id = "source-zip";
  readonly source = "source-code" as const;

  canHandle(file: UploadedFile): boolean {
    return hasExtension(file, ".zip") && isZip(file);
  }
}
