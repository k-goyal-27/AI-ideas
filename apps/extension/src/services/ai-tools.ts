/**
 * Chat AI tools the developer can hand a report to. Nothing is sent by this extension: the tool
 * opens in a new tab under the developer's own account, with the prompt prefilled or on the clipboard.
 */
export interface AiTool {
  id: string;
  label: string;
  /** Builds a link that opens the tool with the prompt already typed in. Absent when the tool has no such link. */
  prefillUrl?: (prompt: string) => string;
  homeUrl: string;
}

export const AI_TOOLS: AiTool[] = [
  { id: "chatgpt", label: "ChatGPT", prefillUrl: (q) => `https://chatgpt.com/?q=${encodeURIComponent(q)}`, homeUrl: "https://chatgpt.com/" },
  { id: "claude", label: "Claude", prefillUrl: (q) => `https://claude.ai/new?q=${encodeURIComponent(q)}`, homeUrl: "https://claude.ai/new" },
  { id: "perplexity", label: "Perplexity", prefillUrl: (q) => `https://www.perplexity.ai/search?q=${encodeURIComponent(q)}`, homeUrl: "https://www.perplexity.ai/" },
  { id: "gemini", label: "Gemini", homeUrl: "https://gemini.google.com/app" },
  { id: "copilot", label: "Microsoft Copilot", homeUrl: "https://copilot.microsoft.com/" },
];

/** Must match HANDOFF_URL_BUDGET in @afi/ai-engine. */
export const URL_PROMPT_BUDGET = 6000;

export type HandoffPlan =
  | { kind: "prefill"; url: string; shortened: boolean }
  | { kind: "copy"; url: string };

/** Decides whether to prefill the prompt in the URL or copy it to the clipboard and open the tool's home page. */
export function planHandoff(tool: AiTool, prompt: string, compactPrompt?: string): HandoffPlan {
  if (tool.prefillUrl) {
    if (encodeURIComponent(prompt).length <= URL_PROMPT_BUDGET) return { kind: "prefill", url: tool.prefillUrl(prompt), shortened: false };
    if (compactPrompt) return { kind: "prefill", url: tool.prefillUrl(compactPrompt), shortened: true };
  }
  return { kind: "copy", url: tool.homeUrl };
}

export const findTool = (id: string): AiTool => AI_TOOLS.find((t) => t.id === id) ?? AI_TOOLS[0]!;
