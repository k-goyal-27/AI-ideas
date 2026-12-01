import type { HealthResponse, InvestigationReport } from "@afi/shared-types";
import { useCallback, useEffect, useRef, useState } from "react";
import { analyze, ApiClientError, fetchHealth } from "../services/api-client";
import { type DetectionResult, detectFile } from "../services/file-detection";
import { DEFAULT_PREFERENCES, loadPreferences, type Preferences, savePreferences } from "../services/preferences";
import {
  bundleFromFileList,
  pickFolderWithFileSystemAccess,
  type SourceFolderResult,
  type SourceFolderSummary,
  supportsDirectoryPicker,
} from "../services/source-folder";

export interface SelectedFile {
  key: string;
  file: File;
  detection?: DetectionResult;
  /** Present for a project folder packaged by the extension. */
  sourceSummary?: SourceFolderSummary;
}

export type Phase = "idle" | "uploading" | "analyzing" | "done" | "error";

export type HealthState =
  | { status: "checking" }
  | { status: "ok"; health: HealthResponse }
  | { status: "unreachable"; message: string };

const FALLBACK_LIMITS = { maxFiles: 10, maxJsonFileBytes: 25 * 1048576, maxZipFileBytes: 20 * 1048576, maxSourceBundleBytes: 20 * 1048576 };

export function useInvestigation() {
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [health, setHealth] = useState<HealthState>({ status: "checking" });
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [readingFolder, setReadingFolder] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const limits = health.status === "ok" ? health.health.limits : FALLBACK_LIMITS;

  const checkHealth = useCallback(async (baseUrl: string) => {
    setHealth({ status: "checking" });
    try {
      setHealth({ status: "ok", health: await fetchHealth(baseUrl) });
    } catch (err) {
      setHealth({ status: "unreachable", message: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  useEffect(() => {
    void loadPreferences().then((p) => {
      setPrefs(p);
      void checkHealth(p.apiBaseUrl);
    });
  }, [checkHealth]);

  const updatePrefs = useCallback(
    (patch: Partial<Preferences>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        void savePreferences(next);
        if (patch.apiBaseUrl && patch.apiBaseUrl !== prev.apiBaseUrl) void checkHealth(next.apiBaseUrl);
        return next;
      });
    },
    [checkHealth],
  );

  const addFiles = useCallback(
    async (incoming: File[]) => {
      setNotice(null);
      const existing = new Set(files.map((f) => f.key));
      const fresh: SelectedFile[] = [];
      for (const file of incoming) {
        const key = `${file.name}:${file.size}:${file.lastModified}`;
        if (existing.has(key)) continue;
        existing.add(key);
        fresh.push({ key, file });
      }
      const room = limits.maxFiles - files.length;
      if (fresh.length > room) {
        setNotice(`Only ${limits.maxFiles} files can be analyzed at once; ${fresh.length - Math.max(room, 0)} file(s) were not added.`);
      }
      const accepted = fresh.slice(0, Math.max(room, 0));
      if (accepted.length === 0) return;
      setFiles((prev) => [...prev, ...accepted]);
      const detected = new Map(
        await Promise.all(accepted.map(async (f) => [f.key, await detectFile(f.file, limits)] as const)),
      );
      setFiles((prev) => prev.map((f) => (detected.has(f.key) ? { ...f, detection: detected.get(f.key) } : f)));
    },
    [files, limits],
  );

  /** Replaces any previously selected project folder with the new one. */
  const setSourceFolder = useCallback((result: SourceFolderResult | null) => {
    if (!result) return;
    if (result.summary.fileCount === 0) {
      setNotice("No source files found in that folder. Select the project root (the folder containing package.json).");
      return;
    }
    const key = `source:${result.summary.rootName}:${Date.now()}`;
    setFiles((prev) => [
      { key, file: result.file, sourceSummary: result.summary, detection: { source: "source-code", supported: true } },
      ...prev.filter((f) => !f.sourceSummary),
    ]);
    setNotice(result.summary.hasPackageJson ? null : "No package.json found: select the project root so the framework and dependencies are detected.");
  }, []);

  /** Uses the File System Access picker when available; returns false so the caller can fall back to <input webkitdirectory>. */
  const pickSourceFolder = useCallback(async (): Promise<boolean> => {
    if (!supportsDirectoryPicker()) return false;
    setReadingFolder(true);
    try {
      setSourceFolder(await pickFolderWithFileSystemAccess());
      return true;
    } catch (err) {
      // Some contexts block the picker (e.g. SecurityError); fall back to the input element.
      if (err instanceof DOMException && (err.name === "SecurityError" || err.name === "NotAllowedError")) return false;
      setNotice(`Could not read the folder: ${err instanceof Error ? err.message : String(err)}`);
      return true;
    } finally {
      setReadingFolder(false);
    }
  }, [setSourceFolder]);

  const addSourceFileList = useCallback(
    async (list: File[]) => {
      setReadingFolder(true);
      try {
        setSourceFolder(await bundleFromFileList(list));
      } finally {
        setReadingFolder(false);
      }
    },
    [setSourceFolder],
  );

  const removeFile = useCallback((key: string) => {
    setFiles((prev) => prev.filter((f) => f.key !== key));
  }, []);

  const analyzableFiles = files.filter((f) => f.detection && !f.detection.error);
  const aiAvailable = health.status === "ok" && health.health.ai.enabled;
  const canAnalyze =
    health.status === "ok" &&
    analyzableFiles.length > 0 &&
    files.every((f) => f.detection) &&
    phase !== "uploading" &&
    phase !== "analyzing";

  const start = useCallback(async () => {
    if (!canAnalyze) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setReport(null);
    setUploadProgress(0);
    setPhase("uploading");
    try {
      const result = await analyze({
        baseUrl: prefs.apiBaseUrl,
        files: analyzableFiles.map((f) => f.file),
        useAI: aiAvailable && prefs.aiConsent,
        signal: controller.signal,
        onUploadProgress: (fraction) => {
          setUploadProgress(fraction);
          if (fraction >= 1) setPhase("analyzing");
        },
      });
      setReport(result);
      setPhase("done");
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "ABORTED") {
        setPhase("idle");
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    } finally {
      abortRef.current = null;
    }
  }, [canAnalyze, prefs, analyzableFiles, aiAvailable]);

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setFiles([]);
    setReport(null);
    setError(null);
    setNotice(null);
    setPhase("idle");
    setUploadProgress(0);
  }, []);

  return {
    prefs,
    updatePrefs,
    health,
    recheckHealth: () => checkHealth(prefs.apiBaseUrl),
    limits,
    files,
    addFiles,
    pickSourceFolder,
    addSourceFileList,
    readingFolder,
    removeFile,
    phase,
    uploadProgress,
    report,
    error,
    notice,
    canAnalyze,
    aiAvailable,
    start,
    cancel,
    reset,
  };
}

export type InvestigationState = ReturnType<typeof useInvestigation>;
