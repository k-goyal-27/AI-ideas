# AI Frontend Performance Investigator

**Lighthouse tells you *that* a page is slow. This tool tells you *which file and line* makes it slow, and how to fix it in React/Next.js.**

A Chrome extension (Manifest V3 side panel) and a Fastify backend. You select a project folder and, optionally, a Lighthouse report of the same app. The tool then:
- analyzes the source code with the TypeScript compiler (parsed, never executed)
- links Lighthouse measurements to the exact components that cause them
- produces evidence-backed findings with transparent severity and one prioritized fix plan

An optional LLM (Gemini, Ollama, Groq and others) explains the findings, but it cannot invent evidence or overrule severity.

> **Status:**
> - **Record this page:** one click reloads the current tab and captures network requests, which JavaScript ran (and which never did), and every React render with its cause, until you stop. No DevTools exports needed.
> - **Analyzed:** source code, Lighthouse reports and HAR network recordings (recorded or uploaded).
> - **Summarized in Metrics, no findings yet:** bundle contents (from a recording or webpack stats) and React renders (from a recording or a React Profiler export).
>
> See [docs/roadmap.md](docs/roadmap.md). Presenting it? See [docs/demo-guide.md](docs/demo-guide.md).

- [Architecture](docs/architecture.md)
- [Sample investigation response](docs/sample-investigation-response.json) (generated from a simulated fixture, with AI off)

## Recording a page

Open your site in a tab, open the side panel and click **Record**. The tab reloads with the cache off; use the page as a visitor would, then click **Stop and add to analysis**. Three files are added to the list like uploads:

| File | Contains | Feeds |
|---|---|---|
| `live-network-….har` | Every request with timings and sizes (no headers, cookies or bodies) | Network findings, Metrics → Network |
| `live-scripts-….json` | Every script the page ran, its size, and how much never ran (V8 coverage); split into packages with source maps or dev-server module URLs | Metrics → Bundle summary |
| `live-react-renders-….json` | Every React commit: which components rendered, how long, and why (props, state, context, parent) | Metrics → React rendering summary |

Notes:
- It uses the `debugger` permission, so Chrome shows a "started debugging this browser" bar while recording. Clicking Cancel on that bar stops the recording.
- React render **times** need a development or profiling build of React (e.g. `next dev`). Production builds still give render counts and causes, but component names are usually minified.
- Package breakdowns need source maps in production (`productionBrowserSourceMaps: true` in Next.js, `build.sourcemap: true` in Vite). Dev servers work without them.
- Unused-code figures need V8 coverage (the `Profiler` protocol domain). Recent Chrome versions (e.g. 158) refuse that domain to extensions; the recording then continues without them and says so.
- Lighthouse cannot run inside an extension; upload its report separately for Core Web Vitals.

## Requirements

- Node.js 20.19 or later
- pnpm 12 (pinned through `packageManager`; `corepack enable` picks it up)
- Chrome 116 or later

## Setup

```bash
pnpm install
cp .env.example .env      # optional: configure AI (see below)
```

## Run the backend

```bash
pnpm dev:api              # http://127.0.0.1:8787, reloads on change
curl http://127.0.0.1:8787/api/health
curl -F files=@fixtures/lighthouse/simulated-lighthouse-12-mobile.json \
     -F useAI=false http://127.0.0.1:8787/api/analyze
```

Production build: `pnpm build:api && node apps/api/dist/server.js`.

## Build and load the extension

```bash
pnpm build:extension      # or: pnpm dev:extension (rebuilds on change)
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select `apps/extension/dist`.
3. Click the toolbar icon. The side panel opens.
4. Click **Select project folder** and choose your React/Next.js project root. Only source files, `package.json` and `next.config` are read; `node_modules`, build output, `.env` files and keys are skipped.
5. Optionally, drop a Lighthouse JSON report and/or a HAR recording of the same app into the panel, then click **Analyze**. For a HAR: DevTools → Network → reload the page → ⬇ *Export HAR*. Only timings, sizes, status codes and redacted URLs are kept; headers, cookies and response bodies are dropped. To get one, use DevTools → Lighthouse → Analyze page load → ⋮ → *Save as JSON*, or run `npx lighthouse <url> --output=json --output-path=report.json`.

After rebuilding, click the reload icon on the extension card. If the API is not on `http://localhost:8787`, click the status chip in the panel header to change the URL.

For a locked-down deployment, set `ALLOWED_EXTENSION_IDS` to your extension ID (shown on `chrome://extensions`).

## Command line (no browser)

```bash
pnpm analyze /path/to/project [/path/to/lighthouse.json] [/path/to/recording.har] [--ai]
```

## Ask AI (no API key needed)

Every report with findings shows an **Ask AI** bar at the top of the dashboard. Pick ChatGPT, Claude, Perplexity, Gemini or Microsoft Copilot, and the report opens in that tool in a new tab, under your own account. The server needs no AI provider and no key for this.

- **ChatGPT, Claude and Perplexity** open with the prompt already filled in (`?q=` link). A full report is usually too long for a URL, so the link carries a shortened prompt with the top findings. Use **Copy prompt** for everything.
- **Gemini and Copilot** have no prefill link. The prompt is copied to the clipboard and the tool opens, so you only need to paste.
- **Download .md** saves the full prompt to attach as a file.

The prompt contains the same redacted metrics and findings that a configured provider would get. Its instructions keep the AI to the measured data, and it treats uploaded content as untrusted. The answer stays in the AI tool, though. Per-finding AI cards, AI plan ordering and the output guardrails need a server-side provider (below).

## AI providers (optional, server-side)

AI is **off by default** (`AI_PROVIDER=none`): you get rule-based findings only. When AI is enabled on the server, every analysis still needs the developer's consent, given through a toggle in the panel. The panel shows whether the provider is local or external. Raw files are never sent. The provider receives only redacted metrics and findings.

| Provider | Cost | `.env` |
|---|---|---|
| **Ollama** (local, private) | Free | `AI_PROVIDER=openai-compatible` `AI_BASE_URL=http://localhost:11434/v1` `AI_MODEL=qwen2.5-coder:7b` |
| LM Studio (local) | Free | `AI_PROVIDER=openai-compatible` `AI_BASE_URL=http://localhost:1234/v1` `AI_MODEL=<loaded model>` |
| Groq | Free tier | `AI_PROVIDER=openai-compatible` `AI_BASE_URL=https://api.groq.com/openai/v1` `AI_MODEL=openai/gpt-oss-120b` `AI_API_KEY=…` |
| OpenRouter | `:free` models | `AI_PROVIDER=openai-compatible` `AI_BASE_URL=https://openrouter.ai/api/v1` `AI_MODEL=<model>:free` `AI_API_KEY=…` |
| Google Gemini | Free tier | `AI_PROVIDER=gemini` `GEMINI_API_KEY=…` `GEMINI_MODEL=gemini-2.5-flash` |

Ollama quick start: `brew install ollama && ollama serve`, then `ollama pull qwen2.5-coder:7b`.

> **Privacy:** on free hosted tiers, the provider may use your prompts to improve its models. For private code, use Ollama or LM Studio.

## Tests

```bash
pnpm typecheck            # strict tsc across all packages
pnpm test                 # Vitest unit and API tests
pnpm exec playwright install chromium   # once
pnpm test:e2e             # builds everything, loads the extension in Chromium, runs the real API with AI off
```

## Layout

```
apps/extension          MV3 side panel (React, Vite, Tailwind)
apps/api                Fastify API (routes, controller, investigation service)
packages/shared-types   Zod schemas and types shared by every layer
packages/data-adapters  Format detection, validation and normalization; redaction
packages/analysis-engine Rule-based analyzers, severity scoring, dedupe
packages/ai-engine      LLM providers, prompts, output schema and guardrails
packages/source-scanner AST scanner for React/Next.js source (TypeScript compiler API, Node-only)
fixtures/               Simulated test reports (clearly labeled)
e2e/                    Playwright extension test
docs/                   Architecture, roadmap, sample response
```
