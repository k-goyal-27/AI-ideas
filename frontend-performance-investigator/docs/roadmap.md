# Roadmap

## Done (first deliverable)

- [x] Monorepo with pnpm workspaces, strict TypeScript, Vitest and Playwright
- [x] Shared Zod schemas for every model in the spec (ProjectMetadata, UploadedFileMetadata, the five metric models, NormalizedPerformanceData, PerformanceFinding, PerformanceAnalysisResult, InvestigationReport, API contracts)
- [x] Adapter architecture: interface, registry, detection, per-file status, redaction helpers
- [x] **Lighthouse adapter (complete):**
  - Metrics: LCP, CLS, FCP, TBT, Speed Index and the performance score
  - Opportunities: unused JS, render-blocking resources, images
  - Metadata: the LCP element, plus framework detection through stack packs
- [x] Detection only, reported as `unsupported-yet`: HAR, webpack stats, React Profiler export, source ZIP
- [x] Analysis engine: registry, Core Web Vitals analyzer, Lighthouse opportunities analyzer, transparent severity, dedupe, prioritisation
- [x] AI engine: OpenAI-compatible provider (Ollama, Groq, OpenRouter, LM Studio, OpenAI) and Gemini provider; prompt with an untrusted-data boundary; output schema; guardrails; one retry; graceful degradation
- [x] Fastify API: `GET /api/health` and `POST /api/analyze`; upload limits; CORS; rate limiting; centralized errors; Zod-validated environment; in-memory processing
- [x] MV3 side panel:
  - Upload: drag-and-drop and file picker, detection chips, remove a file
  - AI consent: toggle with a local/external indicator
  - Progress: measured upload progress, then an indeterminate state while the server works
  - Dashboard: Overview, Metrics, Issues and Plan; empty, loading and error states; New investigation
- [x] Architecture doc, and a sample response (`docs/sample-investigation-response.json`, generated from the simulated fixture with AI off)

## Done (source-code analysis)

- [x] Project folder picker in the side panel:
  - File System Access API, with a `webkitdirectory` fallback
  - Ignored folders are never opened
  - Allow-list rules are shared with the server, which re-checks every path
- [x] `@afi/source-scanner`: AST analysis with the TypeScript compiler API
  - **Facts collected:** heavy imports (curated list), `<img>`/`next/image` elements, `<script>`/`next/script`, `"use client"` routes, effects that set state with no dependency array, inline context values, index keys on dynamic lists, client-side fetching in effects, and `images.unoptimized` in `next.config`
  - **Precision for monorepos:** each file gets the framework of its own workspace
  - **Runtime classification:** server/client/unknown, with client status propagated through imports
  - **Lazy detection:** files loaded through `import()` are recognised as code-split
- [x] `SourceCodeAnalyzer`, which correlates source facts with Lighthouse:
  - LCP element ↔ JSX line, matched by file name, alt text, then a unique class
  - Lighthouse image items ↔ the components that render them
  - Render-blocking and unused-JS URLs ↔ `<script>` tags
  - Static-only findings stay "potential", capped at medium
- [x] Checked against Vercel Commerce, bulletproof-react and Documenso to remove false positives
- [x] `pnpm analyze` command-line runner
- [x] Demo guide

- [x] **HAR (network) analysis**:
  - `HarAdapter` keeps only timings, sizes, status codes and redacted URLs (never headers, cookies, bodies)
  - Repeats counted on the full URL, cache hits ignored; Firefox/Safari exports supported via MIME type
  - `NetworkAnalyzer`: slow document TTFB, duplicate API calls, slow API calls, large scripts, page weight, failed requests
  - First-party vs third-party: the page's site (subdomains included) is yours; embeds and analytics (e.g. YouTube telemetry) get a separate low-severity finding instead of counting as your duplicate or slow API calls
  - Network card in the Metrics tab; `pnpm analyze` accepts a `.har`; JSON/HAR limit raised to 25 MB

- [x] "Ask AI" handoff: open the report in ChatGPT, Claude, Perplexity, Gemini or Copilot (prefilled link or clipboard), with no server-side provider or key

## Not yet verified

- [x] A live LLM call (2026-11-27, Groq): `openai/gpt-oss-120b` and `qwen/qwen3.8-27b` pass validation and enrich the sample report. `openai/gpt-oss-20b` fails with Groq `json_validate_failed` (HTTP 400), so don't use it.
- [ ] Prompt quality with small local models (Ollama) and Gemini still needs testing.
- [ ] Retry once when the provider itself returns an error (today only a validation failure triggers the retry).
- [ ] A **real** Lighthouse report from a sample React or Next.js app (all fixtures are simulated).

## Phase 2: remaining adapters

- [x] **HAR ↔ source code**: repeated and slow API calls point at the `fetch()`/axios/SWR line that makes them, with a likely cause from the effect's dependencies; "Data is fetched on the client inside useEffect" becomes *confirmed* when the HAR contains the request
- [ ] **HAR follow-ups**: API client wrappers (`api.get("/x")`, followed through imports); caching-header checks; a full public-suffix list for site detection
- [x] **Webpack stats**: chunk and initial-JS sizes, largest modules and packages, packages bundled from more than one install path (multi-compiler stats use the client build)
- [ ] **Bundle follow-ups**: pluggable parsers for Vite/Rollup (`rollup-plugin-visualizer`) and the Next.js build manifest
- [x] **React Profiler**: DevTools export v5 (commit durations, per-component self/total time, render causes from change descriptions); other versions are rejected with a clear message
- [ ] **Source ZIP upload** (the folder picker covers this use case; ZIP is still only detected):
  - A streaming unzip that rejects path traversal and enforces entry count and size caps
  - Ignore `node_modules`, `.next`, `dist`, `build`, `.git`, `.env*` and key/cert files
  - AST analysis with the TypeScript Compiler API, covering useEffect dependency patterns, expensive work during render, list keys, heavy imports and missed `dynamic()`/`lazy()` opportunities
  - Every source-code finding is reported as `potential`

## Phase 3: analyzers

- [ ] Bundle, network, React rendering and static source analyzers
- [ ] Cross-source dedupe and correlation, e.g. raise confidence when a heavy import found in source also appears among Lighthouse's unused-JS URLs
- [ ] Extra Lighthouse rules: `lcp-lazy-loaded`, `prioritize-lcp-image`, LCP phase breakdown, third-party summary

## Phase 4 to 6

- [ ] Send relevant source snippets to the AI, with a user-visible preview of exactly what will be sent
- [ ] Testing against sample React (Vite) and Next.js apps in CI
- [ ] Security review; optional API-key auth for shared deployments
- [x] Live page recording (`debugger` permission): network as HAR, JS coverage split by source map / dev-server module, React commits through the DevTools hook
- [ ] Live recording follow-ups: Core Web Vitals (LCP/CLS/INP via PerformanceObserver) during the recording; findings from coverage ("package X is 80% unused on this page") and from render causes ("memo defeated by an inline callback")
- [ ] CLI and CI entry points reusing `data-adapters` and `analysis-engine`
