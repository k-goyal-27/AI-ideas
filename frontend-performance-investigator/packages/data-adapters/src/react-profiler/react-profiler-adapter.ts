import { DetectionOnlyAdapter } from "../core/detection-only-adapter.js";
import type { UploadedFile } from "../core/adapter.js";
import { hasExtension, isRecord, readJson } from "../core/file-utils.js";

/** React DevTools profiler export (`dataForRoots`). Detection only for now. */
export class ReactProfilerAdapter extends DetectionOnlyAdapter {
  readonly id = "react-devtools-profile";
  readonly source = "react-profiler" as const;

  canHandle(file: UploadedFile): boolean {
    if (!hasExtension(file, ".json")) return false;
    const json = readJson(file);
    return isRecord(json) && Array.isArray(json.dataForRoots);
  }
}
