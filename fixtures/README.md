# Fixtures

**Every file in this folder is simulated test data.** The structure follows the real formats (Lighthouse JSON, HAR 1.2, webpack stats, React DevTools profiler export), but the values are invented and describe no real site. Each JSON file has `"_simulated": true`, and the API shows a warning when it processes one.

| File | Purpose |
|---|---|
| `lighthouse/simulated-lighthouse-12-mobile.json` | Slow Next.js page (mobile) used by the end-to-end flow and the sample response |
| `lighthouse/simulated-lighthouse-12-desktop-fast.json` | Fast page; produces no findings |
| `lighthouse/simulated-lighthouse-10-partial.json` | Older report with missing/errored audits |
| `lighthouse/simulated-prompt-injection.json` | Report text that contains an instruction-injection attempt and a fake secret |
| `lighthouse/invalid-*.json` | Validation failure cases |
| `har/`, `bundle/`, `profiler/` | Minimal files for format detection only (their adapters arrive in Phase 2) |
