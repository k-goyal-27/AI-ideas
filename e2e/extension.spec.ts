import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, expect, test } from "@playwright/test";

const EXTENSION_PATH = fileURLToPath(new URL("../apps/extension/dist", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/lighthouse/simulated-lighthouse-12-mobile.json", import.meta.url));
const HAR = fileURLToPath(new URL("../fixtures/har/simulated-minimal.har", import.meta.url));

let context: BrowserContext;
let extensionId: string;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  extensionId = new URL(worker.url()).host;
});

test.afterAll(async () => context?.close());

test("uploads a Lighthouse report and renders the investigation dashboard", async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/index.html`);

  await expect(page.getByText("API connected")).toBeVisible();
  await expect(page.getByText(/AI explanations are off on this server/)).toBeVisible();

  await page.getByTestId("file-input").setInputFiles([FIXTURE, HAR]);
  await expect(page.getByText("Lighthouse", { exact: true })).toBeVisible();
  await expect(page.getByText("Not analyzed yet")).toBeVisible();

  await page.getByRole("button", { name: /Analyze 2 file/ }).click();

  // Overview
  await expect(page.getByText("shop.example.com", { exact: true })).toBeVisible();
  await expect(page.getByText("Next.js")).toBeVisible();
  await expect(page.getByText(/9 findings from 2 analyzer/)).toBeVisible();
  await expect(page.getByText("unsupported-yet")).toBeVisible();
  await page.screenshot({ path: "test-results/overview.png", fullPage: true });

  // Metrics
  await page.getByRole("tab", { name: "Metrics" }).click();
  await expect(page.getByText("5.2 s")).toBeVisible();

  // Issues: expand the top finding and check its evidence
  await page.getByRole("tab", { name: /Issues/ }).click();
  await page.getByRole("button", { name: /Total Blocking Time is poor/ }).click();
  await expect(page.getByText(/Total Blocking Time measured at 1.3 s/)).toBeVisible();
  await page.screenshot({ path: "test-results/issues.png", fullPage: true });

  // Plan → jump to a finding
  await page.getByRole("tab", { name: "Plan" }).click();
  await expect(page.getByText("Rule-based").first()).toBeVisible();
  await page.screenshot({ path: "test-results/plan.png", fullPage: true });
  await page.getByRole("button", { name: /Largest Contentful Paint is poor/ }).click();
  await expect(page.getByText("LCP element: main > section.hero > img.hero-image")).toBeVisible();

  // New investigation resets the panel
  await page.getByRole("button", { name: "New investigation" }).click();
  await expect(page.getByText("Drop performance reports here")).toBeVisible();
});

test("rejects unsupported files before upload", async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/index.html`);
  await page.getByTestId("file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText(/Unsupported file type/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Analyze/ })).toBeDisabled();
});
