import { afterEach, describe, expect, it, vi } from "vitest";
import { createProvider, GeminiProvider, OpenAICompatibleProvider, ProviderError } from "../src/index.js";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("OpenAICompatibleProvider", () => {
  it("calls /chat/completions in JSON mode and returns the message content", async () => {
    fetchMock.mockResolvedValueOnce(json({ choices: [{ message: { content: '{"ok":true}' } }] }));
    const p = new OpenAICompatibleProvider({ baseUrl: "https://api.groq.com/openai/v1/", model: "llama", apiKey: "k", timeoutMs: 1000 });
    expect(await p.generateJSON({ system: "s", user: "u" })).toBe('{"ok":true}');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer k");
    const body = JSON.parse(init!.body as string);
    expect(body).toMatchObject({ model: "llama", response_format: { type: "json_object" } });
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user"]);
  });

  it("omits the Authorization header without a key and detects local endpoints", async () => {
    fetchMock.mockResolvedValueOnce(json({ choices: [{ message: { content: "{}" } }] }));
    const p = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", model: "qwen", timeoutMs: 1000 });
    await p.generateJSON({ system: "s", user: "u" });
    expect((fetchMock.mock.calls[0]![1]!.headers as Record<string, string>).authorization).toBeUndefined();
    expect(p.isLocal).toBe(true);
    expect(new OpenAICompatibleProvider({ baseUrl: "https://openrouter.ai/api/v1", model: "m", timeoutMs: 1 }).isLocal).toBe(false);
  });

  it("throws ProviderError on HTTP errors, network errors and empty content", async () => {
    const p = new OpenAICompatibleProvider({ baseUrl: "http://localhost:1/v1", model: "m", timeoutMs: 1000 });
    fetchMock.mockResolvedValueOnce(new Response("rate limited", { status: 429 }));
    await expect(p.generateJSON({ system: "s", user: "u" })).rejects.toMatchObject({ name: "ProviderError", status: 429 });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(p.generateJSON({ system: "s", user: "u" })).rejects.toThrow(/Could not reach AI provider/);
    fetchMock.mockResolvedValueOnce(json({ choices: [] }));
    await expect(p.generateJSON({ system: "s", user: "u" })).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("GeminiProvider", () => {
  it("sends the key in a header, requests JSON output and joins text parts", async () => {
    fetchMock.mockResolvedValueOnce(json({ candidates: [{ content: { parts: [{ text: '{"a":' }, { text: "1}" }] } }] }));
    const p = new GeminiProvider({ apiKey: "secret", model: "gemini-2.5-flash", timeoutMs: 1000 });
    expect(await p.generateJSON({ system: "sys", user: "usr" })).toBe('{"a":1}');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
    expect(String(url)).not.toContain("secret");
    expect((init!.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret");
    const body = JSON.parse(init!.body as string);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.systemInstruction.parts[0].text).toBe("sys");
  });

  it("surfaces blocked prompts as errors", async () => {
    fetchMock.mockResolvedValueOnce(json({ promptFeedback: { blockReason: "SAFETY" } }));
    const p = new GeminiProvider({ apiKey: "k", model: "m", timeoutMs: 1000 });
    await expect(p.generateJSON({ system: "s", user: "u" })).rejects.toThrow(/SAFETY/);
  });
});

describe("createProvider", () => {
  it("returns null for none and the right class otherwise", () => {
    expect(createProvider({ kind: "none" })).toBeNull();
    expect(createProvider({ kind: "gemini", apiKey: "k", model: "m", timeoutMs: 1 })).toBeInstanceOf(GeminiProvider);
    expect(createProvider({ kind: "openai-compatible", baseUrl: "http://localhost:11434/v1", model: "m", timeoutMs: 1 })).toBeInstanceOf(OpenAICompatibleProvider);
  });
});
