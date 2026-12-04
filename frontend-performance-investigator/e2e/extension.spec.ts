import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, expect, test } from "@playwright/test";

const EXTENSION_PATH = fileURLToPath(new URL("../apps/extension/dist", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/lighthouse/simulated-lighthouse-12-mobile.json", import.meta.url));
const SOURCE_DIR = fileURLToPath(new URL("../fixtures/source/sample-next-shop", import.meta.url));
const HAR = fileURLToPath(new URL("../fixtures/har/simulated-next-shop.har", import.meta.url));
const STATS = fileURLToPath(new URL("../fixtures/bundle/simulated-webpack-stats.json", import.meta.url));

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

  await page.getByTestId("file-input").setInputFiles([FIXTURE, HAR, STATS]);
  await expect(page.getByText("Lighthouse", { exact: true })).toBeVisible();
  await expect(page.getByText("HAR", { exact: true })).toBeVisible();
  await expect(page.getByText("Bundle stats", { exact: true })).toBeVisible();
  await expect(page.getByText("Not analyzed yet")).toHaveCount(0);

  await page.getByRole("button", { name: /Analyze 3 file/ }).click();

  // Overview
  await expect(page.getByText("shop.example.com", { exact: true })).toBeVisible();
  await expect(page.getByText("Next.js")).toBeVisible();
  await expect(page.getByText(/15 findings from 3 analyzer/)).toBeVisible();
  await page.screenshot({ path: "test-results/overview.png", fullPage: true });

  // Ask AI: works with AI off on the server, opening the user's own tool with a prefilled prompt
  await context.route(/^https:\/\/(chatgpt\.com|gemini\.google\.com)\//, (route) => route.fulfill({ body: "stub" }));
  await expect(page.getByTestId("ask-ai")).toBeVisible();
  const [chat] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Open in ChatGPT" }).click()]);
  expect(chat.url()).toMatch(/^https:\/\/chatgpt\.com\/\?q=.+untrusted_data/);
  await chat.close();
  await page.getByLabel("AI tool").selectOption("gemini");
  const [gemini] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Open in Gemini" }).click()]);
  expect(gemini.url()).toBe("https://gemini.google.com/app");
  await gemini.close();
  await expect(page.getByRole("status")).toContainText(/Gemini/);

  // Metrics
  await page.getByRole("tab", { name: "Metrics" }).click();
  await expect(page.getByText("5.2 s")).toBeVisible();
  await expect(page.getByText("Network (HAR)")).toBeVisible();
  await expect(page.getByText("Largest packages")).toBeVisible();
  await expect(page.getByText("Bundled more than once")).toBeVisible();
  await expect(page.getByText("Requested more than once")).toBeVisible();
  await expect(page.getByText("3×")).toHaveCount(2); // /api/products (yours) and YouTube log_event (3rd-party)
  await expect(page.getByText("Your site: example.com")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/simulated-token|abc123/);
  await page.screenshot({ path: "test-results/metrics.png", fullPage: true });

  // Issues: expand the top finding and check its evidence
  await page.getByRole("tab", { name: /Issues/ }).click();
  await page.getByRole("button", { name: /Total Blocking Time is poor/ }).click();
  await expect(page.getByText(/Total Blocking Time measured at 1.3 s/)).toBeVisible();
  await page.getByRole("button", { name: /API request\(s\) are fetched more than once/ }).click();
  await expect(page.getByText(/api\/products\?\[REDACTED\] requested 3 times/)).toBeVisible();
  await page.screenshot({ path: "test-results/issues.png", fullPage: true });

  // Plan → jump to a finding
  await page.getByRole("tab", { name: "Plan" }).click();
  await expect(page.getByText("Rule-based").first()).toBeVisible();
  await page.screenshot({ path: "test-results/plan.png", fullPage: true });
  await page.getByRole("button", { name: /Largest Contentful Paint is poor/ }).click();
  await expect(page.getByText("LCP element: main > section.hero > img.hero-image")).toBeVisible();

  // New investigation resets the panel
  await page.getByRole("button", { name: "New investigation" }).click();
  await expect(page.getByText("Drop a Lighthouse report or HAR file here")).toBeVisible();
});

test("links Lighthouse problems to exact source locations from a project folder", async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/index.html`);
  await expect(page.getByText("API connected")).toBeVisible();

  await page.getByTestId("folder-input").setInputFiles(SOURCE_DIR);
  await expect(page.getByText("sample-next-shop/")).toBeVisible();
  // node_modules, .env, public/ and test files are skipped before anything is read
  await expect(page.getByText(/13 source files .* skipped 2 folders/)).toBeVisible();

  await page.getByTestId("file-input").setInputFiles(FIXTURE);
  await page.getByRole("button", { name: /Analyze 2 file/ }).click();

  // Code-linked findings open first, with file:line visible without expanding anything
  await expect(page.getByRole("tab", { name: /In your code/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("code-findings").getByText("📄 components/Hero.tsx:7").first()).toBeVisible();
  await page.screenshot({ path: "test-results/source-code-tab.png", fullPage: true });

  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByText(/findings from 3 analyzer/)).toBeVisible();
  await page.getByRole("tab", { name: /Issues/ }).click();
  await expect(page.getByText(/Found in your code ·/)).toBeVisible();
  await expect(page.getByText(/Measured by Lighthouse ·/)).toBeVisible();
  const rootCause = page.getByRole("button", { name: /Slow LCP caused by a lazy-loaded hero image in components\/Hero.tsx:7/ });
  await expect(rootCause).toBeVisible();
  await rootCause.click();
  await expect(page.getByText(/Matched to your code by image file "hero.jpg"/)).toBeVisible();
  await page.screenshot({ path: "test-results/source-issues.png", fullPage: true });

  await page.getByRole("tab", { name: "Plan" }).click();
  await page.screenshot({ path: "test-results/source-plan.png", fullPage: true });
  await page.getByRole("tab", { name: "Metrics" }).click();
  await expect(page.getByText("Next.js (app router)")).toBeVisible();
});

test("links repeated and slow API calls in a HAR to the fetch() lines", async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/index.html`);
  await expect(page.getByText("API connected")).toBeVisible();

  await page.getByTestId("folder-input").setInputFiles(SOURCE_DIR);
  await expect(page.getByText("sample-next-shop/")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([FIXTURE, HAR]);
  await page.getByRole("button", { name: /Analyze 3 file/ }).click();

  const codeFindings = page.getByTestId("code-findings");
  await expect(codeFindings.getByText("📄 app/page.tsx:18").first()).toBeVisible();
  await expect(codeFindings.getByText("📄 components/Recommendations.tsx:10").first()).toBeVisible();
  await page.getByRole("tab", { name: /Issues/ }).click();
  const duplicate = page.getByRole("button", { name: /\/api\/products is fetched 3 times in one page load \(HomePage\)/ });
  await expect(duplicate).toBeVisible();
  await duplicate.click();
  await expect(page.getByText(/Likely cause: the useEffect in HomePage runs once per mount/)).toBeVisible();
  await page.screenshot({ path: "test-results/har-code-links.png", fullPage: true });
});

test("rejects unsupported files before upload", async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/index.html`);
  await page.getByTestId("file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText(/Unsupported file type/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Analyze/ })).toBeDisabled();
});
