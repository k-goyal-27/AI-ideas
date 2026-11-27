import { describe, expect, it } from "vitest";
import { findTool, planHandoff, URL_PROMPT_BUDGET } from "../src/services/ai-tools";

describe("planHandoff", () => {
  it("prefills a short prompt in the URL", () => {
    const plan = planHandoff(findTool("claude"), "Why is LCP 5.2 s?");
    expect(plan).toEqual({ kind: "prefill", url: "https://claude.ai/new?q=Why%20is%20LCP%205.2%20s%3F", shortened: false });
  });

  it("falls back to the compact prompt when the full one is too long", () => {
    const plan = planHandoff(findTool("chatgpt"), "x".repeat(URL_PROMPT_BUDGET + 1), "short");
    expect(plan).toEqual({ kind: "prefill", url: "https://chatgpt.com/?q=short", shortened: true });
  });

  it("copies and opens the home page when nothing fits or the tool has no prefill link", () => {
    expect(planHandoff(findTool("chatgpt"), "x".repeat(URL_PROMPT_BUDGET + 1))).toEqual({ kind: "copy", url: "https://chatgpt.com/" });
    expect(planHandoff(findTool("gemini"), "hi")).toEqual({ kind: "copy", url: "https://gemini.google.com/app" });
  });

  it("defaults unknown ids to the first tool", () => {
    expect(findTool("nope").id).toBe("chatgpt");
  });
});
