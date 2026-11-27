# Demo Guide: Performance Investigator

A 10–12 minute live demo for the team, run on a real company React/Next.js project.

---

## What's new since last week (open with this, about 1 minute)

1. **Ask AI, with no API key.** One click opens the report in ChatGPT, Claude, Perplexity, Gemini or Copilot, under the developer's own account. The prompt carries the same redacted findings and guardrails a server-side provider gets.
2. **Live AI explanations, verified against a real model** (Groq `openai/gpt-oss-120b`). Last week this was only unit-tested with a mocked API.
3. **Network analysis from a HAR file.** Export the Network panel and drop it in. The tool finds slow server responses, API calls made several times in one page load, slow API calls, oversized scripts and failed requests. Headers, cookies and response bodies are never kept in the report or sent to AI; the file is processed in memory on our API and discarded.
4. **Network requests linked to code.** With a project folder and a HAR, "`/api/products` is fetched 3 times" now points at `app/page.tsx:18 (HomePage)` and says why (an effect that runs once per mount, so the component mounted 3 times). Slow API calls show the `fetch()` that makes them, and "fetch in useEffect" goes from *potential* to *confirmed* with measured timings. It follows real-world code too: axios instances (`request({ url: "google/reviews" })`), `${BASE_URL}` templates, and wrapper functions and React Query hooks up to the components that use them. An API on another domain than the page (localhost → `qa-api…`) is recognised as **your API** from the code, not reported as third-party.
5. **Code locations for Lighthouse opportunities.** More Lighthouse items now link to the component and line that cause them.

## The one-line pitch

> **Lighthouse tells you *that* your page is slow. This tells you *which file and line* makes it slow, and how to fix it in React/Next.js.**

## The problem (say this first, about 1 minute)

- Every team can run Lighthouse. Few developers can turn "LCP 5.2 s, TBT 1.3 s, reduce unused JavaScript" into a code change.
- Lighthouse only sees the browser. It has never seen your components, your imports, your `next.config` or your `useEffect`s.
- So performance work today is a senior engineer reading reports, guessing at causes, and grepping the codebase. It's slow, and it doesn't scale across projects.

## What it does differently

| Question | Lighthouse | This tool |
|---|---|---|
| Why is LCP slow? | "LCP 5.2 s, LCP element `img.hero-image`" | "`components/Hero.tsx:7` renders that image with `loading="lazy"`. Remove it and add `priority`." |
| Which third-party scripts hurt? | A list of URLs | "This URL is loaded synchronously at `app/layout.tsx:8`. Use `next/script` with `lazyOnload`." |
| Which images waste bytes? | A list of URLs | The component and line that renders each one, plus "image optimization is disabled in `next.config`" |
| What's in our bundle that shouldn't be? | "412 KiB unused JS" in hashed chunk names | "`moment` imported in `ProductGrid.tsx:3`, `recharts` loaded eagerly in `SalesChart.tsx:2`; already-lazy files are excluded" |
| React render problems? | Nothing | `useEffect` that sets state on every render, context values recreated each render, index keys on dynamic lists, whole routes marked `"use client"` |
| What first? | A flat audit list | One ranked plan. Code-linked root causes rank above the metric they explain |
| Can I trust it? | — | Every finding shows its evidence, the exact rule behind its severity, and whether it is **confirmed** (measured) or **potential** (static only) |

---

## Before the demo (tonight)

1. **Set up live AI** (optional, free). Groq is verified. Create `.env` in the repo root:
   ```
   AI_PROVIDER=openai-compatible
   AI_BASE_URL=https://api.groq.com/openai/v1
   AI_MODEL=openai/gpt-oss-120b      # or qwen/qwen3.8-27b. NOT openai/gpt-oss-20b (fails JSON mode)
   AI_API_KEY=your-groq-key
   ```
   Check it with `pnpm analyze fixtures/source/sample-next-shop fixtures/lighthouse/simulated-lighthouse-12-mobile.json --ai`. The output should start with an "AI summary:" line, not "AI: … request failed". Gemini (`AI_PROVIDER=gemini`, key from <https://aistudio.google.com/apikey>) is wired up but not yet verified live.
   > Groq's and Gemini's free tiers may use prompts to improve Google's models. With AI on, the findings sent to Gemini include **file paths, line numbers and one-line code snippets** (never whole files). Check that this is acceptable for the project you demo. If not, leave AI off: the core value doesn't depend on it.
2. **Start everything:**
   ```bash
   pnpm install && pnpm build:extension
   pnpm dev:api
   ```
   Then load `apps/extension/dist` as an unpacked extension (`chrome://extensions` → Developer mode → Load unpacked).
3. **Prepare the company project:**
   - Run it in production mode: `npm run build && npm start`. Dev mode makes the numbers meaningless.
   - Pick the page that matters most, such as the home page or a product page.
   - Open it in Chrome → DevTools → **Lighthouse** → Mobile, Performance → **Analyze page load** → ⋮ → **Save as JSON**.
   - A deployed staging URL works just as well. The source folder must be the same version of the code.
   - **Record a HAR of the same page:** DevTools → Network → tick *Disable cache* → reload → ⬇ **Export HAR**. Keep it under 25 MB (close other tabs, record only the page load).
4. **Do a full dry run.** Pick the project folder, add the Lighthouse JSON and click Analyze. **Read every finding before the call.** Note one or two you have checked in the code, so you can open them live.
5. **Backup if Chrome misbehaves:**
   ```bash
   pnpm analyze /path/to/company-project /path/to/lighthouse.json        # rules only
   pnpm analyze /path/to/company-project /path/to/lighthouse.json --ai   # with Gemini
   ```

---

## Demo script

| Time | What to do | What to say |
|---|---|---|
| 0:00 | Show the Lighthouse report of the company page | "This is what we have today: numbers and generic advice. Which file do I change?" |
| 1:30 | Open the side panel and click **Select project folder** | "It reads only source files. node_modules, build output, .env and keys are skipped before anything is read. Nothing is executed or stored." Point at the "N source files · skipped X folders" line. |
| 2:30 | Drop the Lighthouse JSON **and the HAR**, then click **Analyze** | "The rules engine runs first and is deterministic. AI only explains." |
| 3:00 | **Overview** tab | Score, framework detected from package.json, counts by severity. |
| 4:00 | **Issues** tab: open the top code-linked finding (blue file chip) | "Lighthouse said the LCP element is this image. The tool found the JSX line that renders it." Open the file in your editor at that line. |
| 6:00 | Open a **potential** finding (e.g. a heavy library or a `useEffect` issue) | "Static findings are labelled *potential* and capped at medium. It never claims more than the evidence shows." Expand "Why this severity". |
| 7:00 | **New: Metrics → Network (HAR)** card, then the duplicate-API finding in Issues (blue `app/page.tsx:18` chip) | "Lighthouse can't tell you that `/api/products` is called three times per page load. The HAR can, and now the tool points at the exact `fetch()` line and the likely cause." Open the line in the editor. Then show "fetch in useEffect": it was *potential* last week, now it's *confirmed* by the recording. |
| 7:30 | **Plan** tab | "One ordered plan: what to fix first and why." |
| 8:00 | **New: Ask AI** bar at the top of the dashboard: pick ChatGPT or Claude | "No key and no server cost. The report opens in the developer's own AI tool, prefilled. It holds the same redacted findings, and the prompt keeps the AI to the measured numbers." Show **Copy prompt** and **Download .md** for the full report. |
| 9:00 | *(If AI is on)* open the AI explanation inside a finding | "Now verified against a real model. AI answers are validated: unknown findings, invented numbers or 'confirmed' claims about unverified issues are rejected and retried." |
| 10:00 | Wrap up | The rollout plan below. |

**Tip:** if the company project has *few* findings, that's a good story too. Show that the tool doesn't invent problems, then show the fixture project (`fixtures/source/sample-next-shop` with `fixtures/lighthouse/simulated-lighthouse-12-mobile.json`, clearly labelled simulated) to demonstrate what it catches.

---

## Questions to expect

**"Isn't this just Lighthouse?"**
No. Lighthouse is one *input*. The value is linking its measurements to our source code (file and line), plus React/Next.js-specific static analysis that Lighthouse cannot do because it never sees the code.

**"Is our code safe?"**
- Code is read only from a folder the developer picks, and filtered by an allow-list (`.js/.ts/.jsx/.tsx`, `package.json`, `next.config`).
- It's parsed on our own API server with the TypeScript compiler, never executed, and never written to disk.
- AI is opt-in per analysis. With a local model (Ollama), nothing leaves the machine.

**"How accurate is it?"**
Every finding carries its evidence and the exact rule behind its severity. Static-only findings are marked *potential*. It was tuned against open-source Next.js codebases (Vercel Commerce, bulletproof-react, Documenso) to remove false positives:
- monorepos are analyzed per framework
- server-only code is excluded
- already-lazy components are not flagged
- static skeleton lists are not flagged

**"What does AI cost?"**
- Nothing with **Ask AI** (it uses the developer's own ChatGPT/Claude account), on the Groq or Gemini free tiers, or with a local Ollama model.
- AI is optional; all findings come from the rules engine.

**"Does it work on our other projects?"**
Any React or Next.js project (App or Pages Router; Vite and CRA apps too). No setup inside the project.

---

## Rollout proposal (closing slide)

1. **Now:** developers run it on their own project before a release (extension or `pnpm analyze`), and use **Ask AI** to discuss the report in their own AI tool.
2. **Next (2–3 weeks):**
   - a CI check on every pull request that comments new findings (`pnpm analyze` in GitHub Actions)
   - bundle-stats analysis (exact KB per dependency)
3. **Later:**
   - React Profiler import to *confirm* render issues
   - track scores per project over time
   - an "Analyze current tab" button

## Honest limitations (say them before someone else does)

- **Ask AI** answers stay in the external tool. They are not validated or brought back into the report; that needs the server-side provider.
- Static findings are *potential* until runtime data confirms them.
- Lighthouse is a lab test, so field (real-user) data can differ.
- The heavy-library list is curated, so a library not on the list won't be flagged. Bundle-stats support (planned) will measure real sizes.
- Lighthouse ↔ code matching works best when both come from the same build. LCP matching uses the image file name, alt text or a unique CSS class.
