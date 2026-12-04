# Fixtures

**Every file in this folder is simulated test data.** The structure follows the real formats (Lighthouse JSON, HAR 1.2, webpack stats, React DevTools profiler export), but the values are invented and describe no real site. Each JSON file has `"_simulated": true`, and the API shows a warning when it processes one.

| File | Purpose |
|---|---|
| `lighthouse/simulated-lighthouse-12-mobile.json` | Slow Next.js page (mobile) used by the end-to-end flow and the sample response |
| `lighthouse/simulated-lighthouse-12-desktop-fast.json` | Fast page; produces no findings |
| `lighthouse/simulated-lighthouse-10-partial.json` | Older report with missing/errored audits |
| `lighthouse/simulated-prompt-injection.json` | Report text that contains an instruction-injection attempt and a fake secret |
| `lighthouse/invalid-*.json` | Validation failure cases |
| `har/simulated-next-shop.har` | Page load of the sample shop: slow document TTFB, a duplicated and a slow API call, a 650 KiB chunk, a 404, and auth headers that must never reach the report |
| `har/simulated-minimal.har` | One request with an `Authorization` header (redaction check) |
| `bundle/simulated-webpack-stats.json` | webpack 5 stats: initial vendors chunk with lodash and moment, a lazy chart chunk, lodash bundled twice, a concatenated module and a source map |
| `profiler/simulated-profile-v5.json` | React DevTools export v5 with render reasons: three memoized `ProductCard`s re-rendering on a new `onAdd` prop, and a `CartDrawer` mounted during recording |
