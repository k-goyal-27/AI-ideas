import { useCallback, useEffect, useRef, useState } from "react";
import { attachToTab } from "../services/live/cdp";
import { describeCdpError, LiveRecorder, type RecordingProgress } from "../services/live/recorder";

export type LiveRecorderState =
  | { status: "idle"; last?: { pageUrl?: string; fileCount: number; warnings: string[] } }
  | { status: "starting" }
  | { status: "recording"; startedAt: number; progress?: RecordingProgress }
  | { status: "stopping" }
  | { status: "error"; message: string };

const POLL_MS = 1000;

/** Drives a LiveRecorder on the active tab and hands the recorded files to `onFiles`. */
export function useLiveRecorder(onFiles: (files: File[]) => void) {
  const [state, setState] = useState<LiveRecorderState>({ status: "idle" });
  const recorder = useRef<LiveRecorder | null>(null);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  const start = useCallback(async () => {
    setState({ status: "starting" });
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined) throw new Error("No active tab to record.");
      const cdp = await attachToTab(tab.id).catch((err: unknown) => {
        throw new Error(attachErrorMessage(err));
      });
      const rec = new LiveRecorder(cdp, { creatorVersion: chrome.runtime.getManifest().version });
      recorder.current = rec;
      cdp.onDetach(() => {
        if (recorder.current !== rec) return;
        recorder.current = null;
        setState({
          status: "error",
          message: "Recording stopped because the debugger was detached (Chrome's Cancel button, or the tab was closed). Nothing was added.",
        });
      });
      await rec.start();
      setState({ status: "recording", startedAt: Date.now() });
    } catch (err) {
      await recorder.current?.cancel().catch(() => undefined);
      recorder.current = null;
      const message = err instanceof Error && err.message.startsWith("Could not start") ? err.message : `Could not start recording: ${describeCdpError(err)}.`;
      setState({ status: "error", message });
    }
  }, []);

  const stop = useCallback(async () => {
    const rec = recorder.current;
    if (!rec) return;
    setState({ status: "stopping" });
    try {
      const result = await rec.stop();
      recorder.current = null;
      onFilesRef.current(result.files);
      setState({ status: "idle", last: { pageUrl: result.pageUrl, fileCount: result.files.length, warnings: result.warnings } });
    } catch (err) {
      recorder.current = null;
      setState({ status: "error", message: `Could not finish the recording: ${describeCdpError(err)}.` });
    }
  }, []);

  const cancel = useCallback(async () => {
    const rec = recorder.current;
    recorder.current = null;
    await rec?.cancel().catch(() => undefined);
    setState({ status: "idle" });
  }, []);

  // Live counters while recording.
  const recording = state.status === "recording";
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const rec = recorder.current;
      if (!rec) return;
      void rec.progress().then((progress) => {
        setState((s) => (s.status === "recording" && recorder.current === rec ? { ...s, progress } : s));
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [recording]);

  // Closing the side panel must not leave the debugger attached.
  useEffect(() => () => void recorder.current?.cancel().catch(() => undefined), []);

  return { state, start, stop, cancel };
}

function attachErrorMessage(err: unknown): string {
  const msg = describeCdpError(err);
  if (/another debugger|already attached/i.test(msg)) {
    return "Another tool is already debugging this tab. Close it (or the other recording), then try again.";
  }
  if (/cannot access|cannot attach|chrome:\/\/|chrome-extension:\/\/|webstore/i.test(msg)) {
    return "Chrome does not allow recording this page (chrome:// pages, the Web Store and extension pages). Open your site in the tab and try again.";
  }
  return `Could not start recording: ${msg}`;
}
