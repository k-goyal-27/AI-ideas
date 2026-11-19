import { useEffect, useState } from "react";
import type { Phase } from "../../hooks/useInvestigation";
import { Button, Spinner } from "../../components/ui";

export function ProgressState({ phase, uploadProgress, usingAI, onCancel }: { phase: Phase; uploadProgress: number; usingAI: boolean; onCancel: () => void }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const steps = [
    { label: "Upload", state: phase === "uploading" ? "active" : "done" },
    { label: "Detect & normalize", state: phase === "analyzing" ? "active" : "pending" },
    { label: "Rule-based analysis", state: phase === "analyzing" ? "active" : "pending" },
    ...(usingAI ? [{ label: "AI explanations", state: phase === "analyzing" ? "active" : "pending" }] : []),
  ];

  return (
    <div className="rounded-lg border border-line bg-panel p-3" role="status" aria-live="polite">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-2 font-medium"><Spinner /> {phase === "uploading" ? `Uploading… ${Math.round(uploadProgress * 100)}%` : "Analyzing on the server…"}</span>
        <span className="text-[11px] text-muted">{elapsed}s</span>
      </div>
      <div className="mb-3 h-1 overflow-hidden rounded bg-panel-2">
        {/* Upload progress is measured; server-side progress is not reported, so that bar is indeterminate. */}
        {phase === "uploading" ? (
          <div className="h-full bg-accent transition-all" style={{ width: `${uploadProgress * 100}%` }} />
        ) : (
          <div className="h-full w-full animate-pulse bg-accent/60" />
        )}
      </div>
      <ol className="space-y-1 text-[12px]">
        {steps.map((s) => (
          <li key={s.label} className={s.state === "pending" ? "text-muted" : ""}>
            {s.state === "done" ? "✓" : s.state === "active" ? "›" : "·"} {s.label}
          </li>
        ))}
      </ol>
      {usingAI && <p className="mt-2 text-[11px] text-muted">AI explanations can take up to a minute with local models.</p>}
      <Button variant="ghost" className="mt-3 w-full" onClick={onCancel}>Cancel</Button>
    </div>
  );
}
