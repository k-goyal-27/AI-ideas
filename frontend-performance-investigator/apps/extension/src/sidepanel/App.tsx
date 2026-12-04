import { Header } from "../components/Header";
import { Button } from "../components/ui";
import { ProgressState } from "../features/analysis/ProgressState";
import { ResultsDashboard } from "../features/results/ResultsDashboard";
import { ConsentToggle } from "../features/upload/ConsentToggle";
import { FileList } from "../features/upload/FileList";
import { UploadZone } from "../features/upload/UploadZone";
import { SourceFolderPicker } from "../features/upload/SourceFolderPicker";
import { useInvestigation } from "../hooks/useInvestigation";
import { useLiveRecorder } from "../hooks/useLiveRecorder";
import { LiveRecordCard } from "../features/record/LiveRecordCard";

export function App() {
  const state = useInvestigation();
  const { phase, report } = state;
  const recorder = useLiveRecorder((files) => void state.addFiles(files));
  const busy = phase === "uploading" || phase === "analyzing";
  const recording = recorder.state.status !== "idle" && recorder.state.status !== "error";
  const missing = {
    source: !state.files.some((f) => f.detection?.source === "source-code"),
    lighthouse: !state.files.some((f) => f.detection?.source === "lighthouse"),
  };

  return (
    <div className="flex min-h-full flex-col">
      <Header state={state} />
      <main className="flex-1 space-y-3 p-3">
        {phase === "done" && report ? (
          <>
            <div className="flex items-center justify-between">
              <p className="text-[11px] text-muted">Report generated {new Date(report.createdAt).toLocaleTimeString()}</p>
              <Button variant="ghost" onClick={state.reset}>New investigation</Button>
            </div>
            <ResultsDashboard report={report} aiTool={state.prefs.aiTool} onAiToolChange={(id) => state.updatePrefs({ aiTool: id })} />
          </>
        ) : (
          <>
            <LiveRecordCard recorder={recorder} disabled={busy} missing={missing} />
            <SourceFolderPicker
              onPick={state.pickSourceFolder}
              onFileList={(f) => void state.addSourceFileList(f)}
              reading={state.readingFolder}
              disabled={busy}
            />
            <UploadZone onFiles={(f) => void state.addFiles(f)} disabled={busy} />
            {state.notice && <p className="text-[12px] text-sev-medium">{state.notice}</p>}
            <FileList files={state.files} onRemove={state.removeFile} disabled={busy} />
            <ConsentToggle health={state.health} checked={state.prefs.aiConsent} onChange={(v) => state.updatePrefs({ aiConsent: v })} disabled={busy} />

            {busy ? (
              <ProgressState phase={phase} uploadProgress={state.uploadProgress} usingAI={state.aiAvailable && state.prefs.aiConsent} onCancel={state.cancel} />
            ) : (
              <div className="flex gap-2">
                <Button className="flex-1" disabled={!state.canAnalyze || recording} onClick={() => void state.start()}>Analyze {state.files.length > 0 ? `${state.files.length} file(s)` : ""}</Button>
                {state.files.length > 0 && <Button variant="ghost" onClick={state.reset}>Clear</Button>}
              </div>
            )}

            {phase === "error" && state.error && (
              <div role="alert" className="rounded-md border border-sev-critical/40 bg-sev-critical/10 px-3 py-2 text-[12px]">
                <p className="font-medium text-sev-critical">Analysis failed</p>
                <p className="mt-0.5">{state.error}</p>
              </div>
            )}

            {state.files.length === 0 && phase === "idle" && (
              <section className="space-y-1.5 text-[12px] text-muted">
                <p className="font-medium text-text">Best results: record the page + select its source folder</p>
                <p>The recording measures <em>what</em> is slow; the source analysis finds <em>which file and line</em> causes it. Add a Lighthouse report for Core Web Vitals.</p>
                <p>Lighthouse report: open the page in Chrome → DevTools → Lighthouse → Analyze page load → ⋮ → <em>Save as JSON</em>. Works for localhost and deployed URLs.</p>
                <p>Everything is processed in memory on your API server and never stored.</p>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
