import { useState } from "react";
import type { InvestigationState } from "../hooks/useInvestigation";
import { Button, Chip, Spinner } from "./ui";

export function Header({ state }: { state: InvestigationState }) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(state.prefs.apiBaseUrl);
  const { health } = state;

  const save = () => {
    try {
      const parsed = new URL(url);
      state.updatePrefs({ apiBaseUrl: parsed.origin });
      setEditing(false);
    } catch {
      // keep editing; invalid URL
    }
  };

  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface/95 px-3 py-2 backdrop-blur">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <img src="icons/icon-32.png" alt="" className="h-5 w-5" />
          <h1 className="text-[13px] font-semibold">Performance Investigator</h1>
        </div>
        <button type="button" onClick={() => { setUrl(state.prefs.apiBaseUrl); setEditing((v) => !v); }} title="API settings">
          {health.status === "checking" && <Chip><Spinner className="h-3 w-3" /> Connecting</Chip>}
          {health.status === "ok" && <Chip tone="good">● API connected</Chip>}
          {health.status === "unreachable" && <Chip tone="bad">● API offline</Chip>}
        </button>
      </div>
      {health.status === "unreachable" && !editing && (
        <p className="mt-1.5 text-[11.5px] text-sev-critical">
          {health.message} <button type="button" className="underline" onClick={() => void state.recheckHealth()}>Retry</button>
        </p>
      )}
      {editing && (
        <div className="mt-2 flex gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            aria-label="API base URL"
            className="min-w-0 flex-1 rounded-md border border-line bg-panel px-2 py-1 font-mono text-[12px]"
          />
          <Button variant="ghost" onClick={save}>Save</Button>
        </div>
      )}
    </header>
  );
}
