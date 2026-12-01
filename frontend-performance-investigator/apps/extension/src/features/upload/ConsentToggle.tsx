import type { HealthState } from "../../hooks/useInvestigation";

export function ConsentToggle({ health, checked, onChange, disabled }: { health: HealthState; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  if (health.status !== "ok") return null;
  const { ai } = health.health;

  if (!ai.enabled) {
    return (
      <p className="rounded-md border border-line bg-panel px-3 py-2 text-[11.5px] text-muted">
        AI explanations are off on this server (<code>AI_PROVIDER=none</code>). You will get rule-based findings only.
      </p>
    );
  }

  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-md border border-line bg-panel px-3 py-2">
      <input type="checkbox" className="mt-0.5 accent-accent" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="text-[12px]">
        Send findings to the AI provider for explanations
        <span className="mt-0.5 block text-[11px] text-muted">
          {ai.provider} · {ai.model}{" "}
          {ai.isLocal ? (
            <span className="text-good">runs locally; nothing leaves your machine</span>
          ) : (
            <span className="text-sev-medium">
              external service: findings are sent, including file paths, line numbers and short code snippets (one line each). Full files are never sent.
            </span>
          )}
        </span>
      </span>
    </label>
  );
}
