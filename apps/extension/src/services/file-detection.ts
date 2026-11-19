import { createDefaultAdapterRegistry } from "@afi/data-adapters";
import type { ReportSource } from "@afi/shared-types";

/*
 * Client-side format detection reuses the backend's adapters, so the chip shown before upload
 * always agrees with what the server will detect. The server re-validates everything regardless.
 */

const registry = createDefaultAdapterRegistry();
const ALLOWED = [".json", ".har", ".zip"];

export interface DetectionResult {
  source: ReportSource | null;
  supported: boolean;
  error?: string;
}

export interface FileLimits {
  maxJsonFileBytes: number;
  maxZipFileBytes: number;
}

export async function detectFile(file: File, limits: FileLimits): Promise<DetectionResult> {
  const lower = file.name.toLowerCase();
  if (!ALLOWED.some((ext) => lower.endsWith(ext))) {
    return { source: null, supported: false, error: `Unsupported file type. Allowed: ${ALLOWED.join(", ")}` };
  }
  const limit = lower.endsWith(".zip") ? limits.maxZipFileBytes : limits.maxJsonFileBytes;
  if (file.size > limit) {
    return { source: null, supported: false, error: `File is larger than the ${Math.round(limit / 1048576)} MB limit.` };
  }
  if (file.size === 0) return { source: null, supported: false, error: "File is empty." };

  const buffer = new Uint8Array(await file.arrayBuffer());
  const adapter = registry.detect({ id: "preview", name: file.name, size: file.size, buffer });
  if (!adapter) {
    return { source: null, supported: false, error: "Format not recognised (expected Lighthouse JSON, HAR, webpack stats, React profiler export, or a source ZIP)." };
  }
  return { source: adapter.source, supported: adapter.implemented };
}

export const SOURCE_LABELS: Record<ReportSource, string> = {
  lighthouse: "Lighthouse",
  bundle: "Bundle stats",
  "react-profiler": "React Profiler",
  har: "HAR",
  "source-code": "Source ZIP",
};
