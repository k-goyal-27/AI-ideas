import { useEffect, useState } from "react";
import { Button, Spinner } from "../../components/ui";
import type { useLiveRecorder } from "../../hooks/useLiveRecorder";

export function LiveRecordCard({
  recorder,
  disabled,
  missing = { source: false, lighthouse: false },
}: {
  recorder: ReturnType<typeof useLiveRecorder>;
  disabled?: boolean;
  /** Inputs not added yet that a recording cannot provide on its own. */
  missing?: { source: boolean; lighthouse: boolean };
}) {
  const { state, start, stop, cancel } = recorder;

  return (
    <div className="rounded-lg border border-accent/40 bg-panel p-3" data-testid="live-record">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">Record this page</p>
          <p className="mt-0.5 text-[11.5px] text-muted">Network, JavaScript usage and React renders, captured automatically.</p>
        </div>
        {(state.status === "idle" || state.status === "error") && (
          <Button onClick={() => void start()} disabled={disabled} data-testid="record-start">
            <span aria-hidden className="h-2 w-2 rounded-full bg-sev-critical" /> Record
          </Button>
        )}
        {state.status === "starting" && (
          <Button disabled>
            <Spinner className="h-3 w-3" /> Starting…
          </Button>
        )}
      </div>

      {state.status === "recording" && (
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-2 text-[12px]">
            <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-sev-critical" />
            <span>
              Recording <span className="font-mono">{host(state.progress?.pageUrl) ?? "the page"}</span> · <Elapsed since={state.startedAt} />
            </span>
          </div>
          <p className="text-[11.5px] text-muted">
            The page reloaded. Now use it the way a visitor would (scroll, open menus, add to cart, switch pages), then stop.
          </p>
          <p className="text-[11px] tabular-nums text-muted" data-testid="record-progress">
            {state.progress?.requests ?? 0} requests · {state.progress?.scripts ?? 0} scripts ·{" "}
            {state.progress?.reactDetected ? `${state.progress.reactCommits} React commits` : "React not detected yet"}
          </p>
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => void stop()} data-testid="record-stop">Stop and add to analysis</Button>
            <Button variant="ghost" onClick={() => void cancel()}>Cancel</Button>
          </div>
        </div>
      )}

      {state.status === "stopping" && (
        <p className="mt-2 flex items-center gap-2 text-[12px] text-muted">
          <Spinner className="h-3 w-3" /> Collecting coverage and reading source maps…
        </p>
      )}

      {state.status === "error" && (
        <p role="alert" className="mt-2 text-[12px] text-sev-critical">{state.message}</p>
      )}

      {state.status === "idle" && state.last && (
        <div className="mt-2 space-y-1 text-[11.5px]">
          <p className="text-good">
            Added {state.last.fileCount} recording file(s) from <span className="font-mono">{host(state.last.pageUrl) ?? "the page"}</span>. Click Analyze below.
          </p>
          {state.last.warnings.map((w) => <p key={w} className="text-sev-medium">{w}</p>)}
          {(missing.source || missing.lighthouse) && (
            <p className="text-muted" data-testid="record-missing">
              A recording has no {[missing.lighthouse && "Lighthouse score or Core Web Vitals", missing.source && "file and line locations"].filter(Boolean).join(" and no ")}.
              {" "}For the full report, also {[missing.source && "select the project folder", missing.lighthouse && "add a Lighthouse JSON"].filter(Boolean).join(" and ")} before analyzing.
            </p>
          )}
        </div>
      )}

      {(state.status === "idle" && !state.last) && (
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          Reloads the current tab with the cache off. While recording, Chrome shows a bar saying the extension "started debugging this
          browser"; it goes away when you stop. Headers, cookies and response bodies are never recorded.
        </p>
      )}
    </div>
  );
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return <span className="tabular-nums">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

function host(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).host : undefined;
  } catch {
    return undefined;
  }
}
