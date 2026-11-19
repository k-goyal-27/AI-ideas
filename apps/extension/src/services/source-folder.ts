import {
  classifySourcePath,
  isIgnoredDirectory,
  type SourceBundle,
  SOURCE_BUNDLE_FILE_SUFFIX,
  SOURCE_BUNDLE_KIND,
  SOURCE_LIMITS,
} from "@afi/shared-types";

/*
 * Reads a developer-selected project folder into a source bundle.
 *
 * Privacy rules (shared with the server via classifySourcePath):
 *  - node_modules, build output (.next, dist, build, out), .git, caches and public/ are never opened
 *  - only .js/.jsx/.ts/.tsx/.mjs/.cjs, package.json and next.config.* are read
 *  - .env files, keys/certificates, tests, stories and type declarations are skipped
 * Nothing is uploaded until the developer clicks Analyze.
 */

export interface SourceFolderSummary {
  rootName: string;
  fileCount: number;
  totalBytes: number;
  skipped: SourceBundle["skipped"];
  hasPackageJson: boolean;
}

export interface SourceFolderResult {
  file: File;
  summary: SourceFolderSummary;
}

interface DirHandle {
  name: string;
  kind: "directory";
  values(): AsyncIterable<DirHandle | FileHandle>;
}
interface FileHandle {
  name: string;
  kind: "file";
  getFile(): Promise<File>;
}

type PickerWindow = Window & { showDirectoryPicker?: (options?: { mode?: "read" }) => Promise<DirHandle> };

export function supportsDirectoryPicker(): boolean {
  return typeof (window as PickerWindow).showDirectoryPicker === "function";
}

/** Opens the native folder picker and walks it, skipping ignored directories without opening them. */
export async function pickFolderWithFileSystemAccess(): Promise<SourceFolderResult | null> {
  let root: DirHandle;
  try {
    root = await (window as PickerWindow).showDirectoryPicker!({ mode: "read" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null; // user cancelled
    throw err;
  }
  const builder = new BundleBuilder(root.name);
  const walk = async (dir: DirHandle, prefix: string): Promise<void> => {
    for await (const entry of dir.values()) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === "directory") {
        if (isIgnoredDirectory(entry.name) || entry.name.startsWith(".")) builder.skipped.ignoredDirectories += 1;
        else await walk(entry, path);
      } else if (builder.accepts(path)) {
        await builder.add(path, await entry.getFile());
      }
    }
  };
  await walk(root, "");
  return builder.finish();
}

/** Fallback for <input webkitdirectory>: paths arrive as "root/sub/file.tsx". */
export async function bundleFromFileList(files: File[]): Promise<SourceFolderResult | null> {
  if (files.length === 0) return null;
  const rootName = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split("/")[0] ?? "project";
  const builder = new BundleBuilder(rootName);
  const countedDirs = new Set<string>();
  for (const file of files) {
    const full = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? file.name;
    const path = full.split("/").slice(1).join("/");
    const dirs = path.split("/").slice(0, -1);
    const ignoredAt = dirs.findIndex((d) => isIgnoredDirectory(d) || d.startsWith("."));
    if (ignoredAt >= 0) {
      const key = dirs.slice(0, ignoredAt + 1).join("/");
      if (!countedDirs.has(key)) {
        countedDirs.add(key);
        builder.skipped.ignoredDirectories += 1;
      }
      continue;
    }
    if (builder.accepts(path)) await builder.add(path, file);
  }
  return builder.finish();
}

class BundleBuilder {
  readonly skipped: SourceBundle["skipped"] = { ignoredDirectories: 0, ignoredFiles: 0, tooLarge: 0 };
  private readonly files: SourceBundle["files"] = [];
  private total = 0;

  constructor(private readonly rootName: string) {}

  accepts(path: string): boolean {
    if (!classifySourcePath(path).include) {
      this.skipped.ignoredFiles += 1;
      return false;
    }
    return true;
  }

  async add(path: string, file: File): Promise<void> {
    if (
      file.size > SOURCE_LIMITS.maxFileBytes ||
      this.total + file.size > SOURCE_LIMITS.maxTotalBytes ||
      this.files.length >= SOURCE_LIMITS.maxFiles
    ) {
      this.skipped.tooLarge += 1;
      return;
    }
    this.total += file.size;
    this.files.push({ path, content: await file.text() });
  }

  finish(): SourceFolderResult {
    const bundle: SourceBundle = {
      kind: SOURCE_BUNDLE_KIND,
      version: 1,
      rootName: this.rootName,
      createdAt: new Date().toISOString(),
      skipped: this.skipped,
      files: this.files,
    };
    const json = JSON.stringify(bundle);
    const safeName = this.rootName.replace(/[^\w.-]+/g, "_") || "project";
    return {
      file: new File([json], `${safeName}${SOURCE_BUNDLE_FILE_SUFFIX}`, { type: "application/json" }),
      summary: {
        rootName: this.rootName,
        fileCount: this.files.length,
        totalBytes: this.total,
        skipped: this.skipped,
        hasPackageJson: this.files.some((f) => f.path === "package.json" || f.path.endsWith("/package.json")),
      },
    };
  }
}
