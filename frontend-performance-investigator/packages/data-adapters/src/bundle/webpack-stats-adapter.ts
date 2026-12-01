import { DetectionOnlyAdapter } from "../core/detection-only-adapter.js";
import type { UploadedFile } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";

/** Webpack `stats.json` (from `--json` or webpack-bundle-analyzer). Detection only for now. */
export class WebpackStatsAdapter extends DetectionOnlyAdapter {
  readonly id = "webpack-stats";
  readonly source = "bundle" as const;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".json")) return false;
    const json = readJson(file);
    if (!isRecord(json)) return false;
    const hasAssetsOrChunks = Array.isArray(json.assets) || Array.isArray(json.chunks);
    const looksLikeWebpack = typeof json.hash === "string" || typeof json.version === "string" || Array.isArray(json.modules);
    return hasAssetsOrChunks && looksLikeWebpack && !("lighthouseVersion" in json);
  }
}
