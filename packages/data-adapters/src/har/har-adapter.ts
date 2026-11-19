import { DetectionOnlyAdapter } from "../core/detection-only-adapter.js";
import type { UploadedFile } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";

/** HTTP Archive 1.2. Detection only for now; parsing and redaction are planned for Phase 2. */
export class HarAdapter extends DetectionOnlyAdapter {
  readonly id = "har-1.2";
  readonly source = "har" as const;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".har", ".json")) return false;
    const json = readJson(file);
    return isRecord(json) && isRecord(json.log) && Array.isArray(json.log.entries);
  }
}
