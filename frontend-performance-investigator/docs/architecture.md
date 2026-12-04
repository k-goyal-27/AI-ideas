# Architecture

AI Frontend Performance Investigator turns performance reports from a React or Next.js app into an evidence-backed investigation report. Deterministic rules decide **what** is wrong and **how severe** it is. An optional LLM explains the findings and helps order them, but it cannot add evidence or overrule severity.

```
 Chrome side panel ──multipart──▶ Fastify API ──▶ AdapterRegistry ──▶ NormalizedPerformanceData
 (apps/extension)                 (apps/api)       (data-adapters)                │
        ▲                                                                         ▼
        │                                                              AnalysisEngine (rules)
        │                                                              (analysis-engine)
        │                                                                         │ findings
        │                                                                         ▼
        └────── InvestigationReport (Zod-validated) ◀── merge ◀── AI engine (optional, validated)
                                                                   (ai-engine → LLMProvider)
```

## Packages

| Package | Responsibility | Depends on |
|---|---|---|
| `packages/shared-types` | Zod schemas and inferred types for every contract: metrics, findings, report, API | zod |
| `packages/data-adapters` | Format detection, validation and normalization, plus redaction helpers. One adapter per format | shared-types |
| `packages/analysis-engine` | Rule-based analyzers, transparent severity scoring, dedupe and prioritisation | shared-types |
| `packages/source-scanner` | AST scanner (TypeScript compiler API) that turns a source bundle into facts. Node-only, injected into the source adapter | shared-types, typescript |
| `packages/ai-engine` | Provider abstraction (OpenAI-compatible, Gemini), prompts, output schema and guardrails | shared-types, data-adapters (redaction only) |
| `apps/api` | Fastify server: upload handling, limits, CORS, rate limiting and pipeline orchestration | all packages |
| `apps/extension` | MV3 side panel UI (React and Tailwind) | shared-types, data-adapters (client-side detection), analysis-engine (thresholds for display) |

The packages export TypeScript source (`"exports": "./src/index.ts"`). Vite bundles them into the extension, and tsup bundles them into `apps/api/dist/server.js`. Nothing is published separately.

The extension imports `data-adapters` and `analysis-engine` so that the file-type chips and metric ratings use the **same code** as the server. Both packages are browser-safe, with no Node APIs.

## Data flow (`POST /api/analyze`)

1. **Upload.** `analyze.controller.ts` reads the multipart parts into memory buffers. Nothing is written to disk, so there are no temp files to clean up.
   - **Allowed types:** `.json`, `.har` and `.zip`.
   - **Limits:** 25 MB per JSON/HAR file (`MAX_JSON_FILE_MB`; real HAR exports are often over 5 MB), 20 MB per ZIP, 10 files at most (all configurable).
   - **File names:** reduced to the base name and limited to a safe character set.
2. **Detection.** `AdapterRegistry.detect` asks each adapter's `canHandle` in registration order. JSON is parsed once per file and cached.
3. **Validation and parsing.** The registry runs each adapter's `validate` and then `parse`, and merges the outputs into `NormalizedPerformanceData`. Each file gets a status:

   | Status | Meaning |
   |---|---|
   | `parsed` | An adapter processed the file |
   | `unsupported-yet` | The format was recognised, but its adapter only detects it so far |
   | `invalid` | The format was recognised, but validation or parsing failed |
   | `unrecognized` | No adapter recognised the file |

4. **Analysis.** `AnalysisEngine.run` executes every analyzer whose `requires` collections are non-empty.
   - Each finding is validated with `PerformanceFindingSchema`, so a finding cannot exist without evidence.
   - Findings that share a `dedupeKey` are merged.
   - The result is sorted by `priorityScore` (severity weight × confidence, with potential findings discounted).
5. **AI (optional).** The AI stage runs only when the server has a provider **and** the request has `useAI=true`. Without consent there is no call at all. See [AI guardrails](#ai-guardrails).
6. **Report.** The pipeline assembles an `InvestigationReport`:
   - `handoff`: a chat-ready prompt for the developer's own AI tool (see [AI handoff](#ai-handoff)), present whenever there are findings
   - an optimization plan (AI order where valid, then rule order)
   - disclaimers

   The report is parsed with `InvestigationReportSchema` before it is returned, and the extension validates it again on receipt.

## Source-code analysis

1. **Folder selection (extension).** `services/source-folder.ts` walks the folder the developer picks.
   - Ignored directories (`node_modules`, `.next`, `dist`, `build`, `.git`, `public`, …) are never opened.
   - Only paths accepted by `classifySourcePath` (in shared-types) are read.
   - The files become one JSON *source bundle* (`<name>.afi-source.json`, up to 20 MB).
2. **Server re-check.** `SourceBundleAdapter` re-applies the same path rules and size caps, then calls the injected `scanSource`.
3. **Scanning.** `scanSource` parses each file with `ts.createSourceFile`: syntax only, no type-checking and no execution. It records:
   - **Facts:** heavy imports, images, scripts, React patterns and `next.config` flags.
   - **Framework per file:** taken from the nearest `package.json`, which handles monorepos.
   - **Runtime per file:** route handlers, `pages/api`, `server-only/` and `"use server"` files count as server. Anything statically imported from a `"use client"` file counts as client.
   - **Code-splitting:** files that are targets of `import()` are marked as lazily loaded.
4. **Analysis.** `SourceCodeAnalyzer` turns facts into findings. When a Lighthouse report is present, it links them:
   - **LCP element ↔ JSX element**, matched in this order: image file name with the build hash removed, then alt text, then a unique CSS class. Ambiguous matches are dropped.
   - **Lighthouse image opportunities ↔ the components that render those files.**
   - **Render-blocking and unused-JS URLs ↔ `<script>` tags with the same host and path.**

      - **HAR API requests ↔ `fetch()`/axios/`useSWR` call sites** with a static URL, matched by method and path (prefix for template URLs). Repeated and slow API findings gain the call-site line and a likely cause; `client-fetch-in-effect` becomes confirmed when the recording contains its request.

   A linked finding is **confirmed**, and its severity follows the measured metric. Static-only findings are **potential** and capped at medium. Confirmed, code-linked findings get a 1.15× priority boost, so the root cause ranks just above the metric it explains.

## Key contracts

```ts
interface PerformanceDataAdapter {
  id: string; source: ReportSource; implemented: boolean;
  canHandle(file: UploadedFile): boolean;            // cheap sniffing, never throws
  validate(file: UploadedFile): ValidationResult;
  parse(file: UploadedFile): Promise<AdapterOutput>; // partial NormalizedPerformanceData
}

interface Analyzer {
  id: string; requires: MetricCollectionKey[];       // e.g. ["lighthouse"]
  analyze(data: NormalizedPerformanceData): PerformanceFinding[];
}

interface LLMProvider {
  name: string; model: string; isLocal: boolean;
  generateJSON(req: { system: string; user: string }): Promise<string>;
}
```

`PerformanceFinding` extends the fields in the original spec with the following:

| Field | Purpose |
|---|---|
| `status` | `confirmed` (measured) or `potential` (unverified opportunity) |
| `evidenceRefs[]` | `{fileId, source, path, metric?, resource?}`, pointing into the original report |
| `severityRationale` | The exact rule and threshold that produced the severity |
| `dedupeKey` | Findings that share it describe the same underlying issue |
| `analyzerId` | Which analyzer produced the finding |
| `ai?` | AI enrichment, kept separate from the engine's own text |

**Extending the system:**
- To add a format, write an adapter and register it in `createDefaultAdapterRegistry`.
- To add a rule, write an analyzer and register it in `createDefaultAnalysisEngine`.
- Neither change touches the registry or engine core. `registry.test.ts` and `engine.test.ts` prove this.

## Severity rules (analysis-engine)

**Measured metrics.** The thresholds live in `rules/thresholds.ts`:

| Metric | Good | Poor | Source |
|---|---|---|---|
| LCP | ≤ 2.5 s | > 4 s | web.dev Core Web Vitals |
| CLS | ≤ 0.1 | > 0.25 | web.dev Core Web Vitals |
| FCP | ≤ 1.8 s | > 3 s | web.dev |
| TBT | ≤ 200 ms (desktop: 150 ms) | > 600 ms (desktop: 350 ms) | Lighthouse scoring curves |
| Speed Index | ≤ 3.4 s (desktop: 1.3 s) | > 5.8 s (desktop: 2.3 s) | Lighthouse scoring curves |

A metric becomes:
- **critical** above twice the poor threshold
- **high** above the poor threshold
- **medium** above the good threshold

Confidence is 0.9, because lab data is reliable for the tested conditions but is not field data.

**Opportunities** (unused JS, render-blocking resources, images) are rated on the tool's *estimated* savings:
- **not reported** below 10 KiB and below 50 ms
- **medium** at 100 KiB or more, or 150 ms or more
- **low** otherwise

Opportunities are capped at medium, and their confidence is 0.75, because the savings are estimates.

## AI guardrails

The AI layer runs only after an explicit opt-in. Before anything is sent:
- **Inputs:** project metadata, compact metrics and findings. Raw files are never sent.
- **Redaction:** URLs lose query strings and credentials, secret patterns (API keys, JWTs, bearer tokens) are replaced, and long strings are truncated.
- **Untrusted data:** everything taken from reports goes inside `<untrusted_data>…</untrusted_data>`, and any closing tag inside the data is escaped. The system prompt tells the model to ignore instructions found in that block.

`validateAiOutput` then checks the response:

| Check | Result |
|---|---|
| Not JSON, or fails `AiOutputSchema` | fatal |
| A severity override without a reason | fatal (enforced by the schema) |
| Unknown or duplicate `findingId` | entry dropped |
| Number-with-unit claims (`1.7 s`, `300 KiB`, `40%`) not traceable to the provided data, including ms→s and bytes→KiB conversions | entry dropped |
| A `potential` finding described as confirmed | entry dropped |
| A finding with no explanation | reported as a problem |

If any problem is found, the model is retried **once** with the problems as feedback. The better of the two attempts is kept, and the remaining problems are shown to the user as "notices".

The engine's severity is never replaced. An AI `severityOverride` is shown next to it as a suggestion, with its reason. If the provider fails or times out, the report still returns with `ai.status = "failed"` and the full rule-based findings.

**Providers:**
- `OpenAICompatibleProvider` covers Ollama, LM Studio, Groq, OpenRouter, OpenAI and anything else that speaks `/chat/completions`.
- `GeminiProvider` calls Gemini's REST API, with the key in a header.

Both use `fetch`, with no SDKs. `isLocal` is true for localhost endpoints, and the extension uses it to tell the user whether data leaves the machine.

## AI handoff

The "Ask AI" bar lets a developer use AI with no provider configured on the server.

- `buildHandoffPrompt` (`packages/ai-engine/src/prompts/handoff.ts`) reuses `buildPromptPayload` and `sanitizeForPrompt`, so it carries the same redacted data as a provider call. Instead of the JSON contract, it asks for a readable answer, but keeps the guardrails: no invented numbers, "potential" means unverified, and the `<untrusted_data>` boundary.
- Both prompts carry the report's own caveats ("Notes from the analysis tool") and the `developmentBuild` flag. The AI is told to lead with "re-measure a production build" when the numbers come from `next dev`.
- `buildCompactHandoffPrompt` keeps the encoded prompt within `HANDOFF_URL_BUDGET` (6,000 characters), so it fits in a `?q=` link. It uses plain text rather than JSON, since JSON punctuation triples in size when URL-encoded. It drops lower-priority findings first, but keeps up to half the places for code-linked findings (`isCodeLinked`) and prefers their `file:line` evidence lines.
- The extension (`apps/extension/src/services/ai-tools.ts`, `planHandoff`) prefills the full prompt if it fits, then the compact one. If neither fits, or the tool has no prefill link, it copies the full prompt and opens the tool's home page. The extension itself sends nothing.

**What this does not give you:** the AI's answer is never validated or brought back into the report. Use a server-side provider for that.

## Security and privacy

- AI keys exist only in the API's environment. The extension stores only `apiBaseUrl` and `aiConsent` in `chrome.storage.local`.
- Uploads stay in memory and are never persisted. Logs never include request bodies, and Fastify redacts the `authorization`, `cookie` and `x-goog-api-key` headers.
- **Extension permissions:** `sidePanel`, `storage` and `debugger`. `debugger` is used only while the user records a tab (`apps/extension/src/services/live/`): it attaches on the Record click and detaches on Stop, Cancel or panel close. The recorder copies no headers, cookies or bodies, and strips local folder paths from source-map module names before anything is uploaded. There are no host permissions, so the extension relies on CORS from its own API.
- **CORS:**
  - Requests with no Origin header (curl, server-to-server) are allowed.
  - `chrome-extension://` origins are allowed if listed in `ALLOWED_EXTENSION_IDS`, or any extension when the list is empty.
  - Localhost origins are allowed outside production only.
- Rate limiting is on by default (30 requests per minute, configurable).
- Uploaded content is never executed. The planned ZIP adapter will filter `node_modules`, `.next`, `dist`, `build`, `.git`, `.env*` and key files, and will reject path traversal before any AST analysis.

## Testing

| Layer | Tool | Where |
|---|---|---|
| Schemas, adapters, redaction, analyzers, severity, dedupe, AI validation and retry, providers (mocked fetch), API routes (`fastify.inject`) | Vitest | `packages/*/test`, `apps/api/test` |
| Extension end to end: loads the unpacked MV3 build in Chromium, uploads fixtures against the real API (AI off) | Playwright | `e2e/` |
| Strict type checking (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`) | tsc | `pnpm typecheck` |

All fixtures are simulated and labeled as such (`fixtures/README.md`).
