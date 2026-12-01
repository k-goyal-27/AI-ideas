import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import {
  classifySourcePath,
  isIgnoredDirectory,
  type SourceBundle,
  SOURCE_BUNDLE_KIND,
  SOURCE_LIMITS,
} from "@afi/shared-types";

/**
 * Builds a source bundle from a directory on disk, applying exactly the same rules as the
 * extension's folder picker. Used by tests and future CLI/CI entry points.
 */
export function bundleFromDirectory(root: string): SourceBundle {
  const bundle: SourceBundle = {
    kind: SOURCE_BUNDLE_KIND,
    version: 1,
    rootName: basename(root),
    createdAt: new Date().toISOString(),
    skipped: { ignoredDirectories: 0, ignoredFiles: 0, tooLarge: 0 },
    files: [],
  };
  let total = 0;

  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        if (isIgnoredDirectory(name) || name.startsWith(".")) bundle.skipped.ignoredDirectories += 1;
        else walk(full);
        continue;
      }
      const rel = relative(root, full).split(sep).join("/");
      if (!classifySourcePath(rel).include) {
        bundle.skipped.ignoredFiles += 1;
        continue;
      }
      if (stat.size > SOURCE_LIMITS.maxFileBytes || total + stat.size > SOURCE_LIMITS.maxTotalBytes || bundle.files.length >= SOURCE_LIMITS.maxFiles) {
        bundle.skipped.tooLarge += 1;
        continue;
      }
      total += stat.size;
      bundle.files.push({ path: rel, content: readFileSync(full, "utf8") });
    }
  };
  walk(root);
  return bundle;
}
