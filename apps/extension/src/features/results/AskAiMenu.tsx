import type { AiHandoff } from "@afi/shared-types";
import { useState } from "react";
import { Button, Card } from "../../components/ui";
import { AI_TOOLS, findTool, planHandoff } from "../../services/ai-tools";

/**
 * "Ask AI" call to action: opens the report in the developer's own chat AI tool, so no API key
 * or server-side provider is needed.
 */
export function AskAiMenu({ handoff, toolId, onToolChange }: { handoff: AiHandoff; toolId: string; onToolChange: (id: string) => void }) {
  const tool = findTool(toolId);
  const [message, setMessage] = useState<string | null>(null);

  const copy = async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(handoff.prompt);
      return true;
    } catch {
      return false;
    }
  };

  const open = async () => {
    const plan = planHandoff(tool, handoff.prompt, handoff.compactPrompt);
    if (plan.kind === "prefill") {
      window.open(plan.url, "_blank", "noopener");
      setMessage(plan.shortened ? `Opened ${tool.label} with a shortened prompt (top findings only). Use "Copy prompt" for the full report.` : null);
      return;
    }
    const copied = await copy();
    window.open(plan.url, "_blank", "noopener");
    setMessage(copied ? `Prompt copied. Paste it into ${tool.label}.` : `Could not copy automatically. Use "Download .md" and attach it in ${tool.label}.`);
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([handoff.prompt], { type: "text/markdown" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "performance-investigation-prompt.md" });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div data-testid="ask-ai">
      <Card className="space-y-2 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] font-medium">Ask AI about these findings</span>
          <select
            aria-label="AI tool"
            value={tool.id}
            onChange={(e) => onToolChange(e.target.value)}
            className="rounded-md border border-line bg-surface px-2 py-1 text-[12px]"
          >
            {AI_TOOLS.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
          <Button onClick={() => void open()}>Open in {tool.label}</Button>
          <Button variant="ghost" onClick={() => void copy().then((ok) => setMessage(ok ? "Prompt copied." : "Clipboard access was denied."))}>
            Copy prompt
          </Button>
          <Button variant="ghost" onClick={download}>Download .md</Button>
        </div>
        <p className="text-[11px] text-muted">
          Opens {tool.label} in a new tab under your own account. The findings are sent to {tool.label}, including file paths, line numbers and short code snippets.
          Secrets are redacted and full files are never included.
        </p>
        {message && <p role="status" className="text-[11.5px] text-accent">{message}</p>}
      </Card>
    </div>
  );
}
