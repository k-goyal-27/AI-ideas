import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
  // Builds the extension and API, then runs the API with AI disabled (rules-only) for the smoke test.
  webServer: {
    command: "pnpm build && node apps/api/dist/server.js",
    url: "http://127.0.0.1:8787/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { AI_PROVIDER: "none", PORT: "8787", NODE_ENV: "test", LOG_LEVEL: "warn" },
  },
});
