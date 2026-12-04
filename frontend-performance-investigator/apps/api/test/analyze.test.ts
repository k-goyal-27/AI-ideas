import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { LLMProvider } from "@afi/ai-engine";
import { InvestigationReportSchema } from "@afi/shared-types";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, isAllowedOrigin } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { sanitizeFileName } from "../src/controllers/analyze.controller.js";

const FIXTURES = fileURLToPath(new URL("../../../fixtures/", import.meta.url));
const config = loadConfig({ NODE_ENV: "test", MAX_JSON_FILE_MB: "1", MAX_FILES: "3" });

type Part = { name: string; filename?: string; content: string | Buffer };

function multipart(parts: Part[]) {
  const boundary = "----afi-test-boundary";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const disposition = p.filename ? `form-data; name="${p.name}"; filename="${p.filename}"` : `form-data; name="${p.name}"`;
    const type = p.filename ? "Content-Type: application/octet-stream\r\n" : "";
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disposition}\r\n${type}\r\n`), Buffer.from(p.content), Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

const fixtureFile = (rel: string, name = rel.split("/").pop()!): Part => ({ name: "files", filename: name, content: readFileSync(`${FIXTURES}${rel}`) });

let app: FastifyInstance;
afterEach(async () => app?.close());

async function post(parts: Part[], provider: LLMProvider | null = null) {
  app = await buildApp(config, { provider, logger: false });
  return app.inject({ method: "POST", url: "/api/analyze", ...multipart(parts) });
}

describe("GET /api/health", () => {
  it("reports status, AI configuration and limits", async () => {
    app = await buildApp(config, { provider: null, logger: false });
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", ai: { enabled: false, provider: "none" }, limits: { maxFiles: 3 } });
  });
});

describe("POST /api/analyze", () => {
  it("runs the full Lighthouse pipeline and returns a schema-valid report", async () => {
    const res = await post([fixtureFile("lighthouse/simulated-lighthouse-12-mobile.json"), { name: "useAI", content: "false" }]);
    expect(res.statusCode).toBe(200);
    const report = InvestigationReportSchema.parse(res.json());
    expect(report.ai.status).toBe("disabled");
    expect(report.data.project.framework).toBe("nextjs");
    expect(report.analysis.severityCounts).toEqual({ critical: 1, high: 2, medium: 5, low: 1 });
    expect(report.optimizationPlan[0]).toMatchObject({ rank: 1, findingId: report.analysis.findings[0]!.id, rationaleSource: "rules" });
    expect(JSON.stringify(report)).not.toContain("token=abc123");
    // Even with AI off, the report carries a prompt for the developer's own AI tool.
    expect(report.handoff?.prompt).toContain(report.analysis.findings[0]!.id);
    expect(encodeURIComponent(report.handoff!.compactPrompt!).length).toBeLessThanOrEqual(6000);
  });

  it("returns no findings for a fast page", async () => {
    const res = await post([fixtureFile("lighthouse/simulated-lighthouse-12-desktop-fast.json")]);
    const report = InvestigationReportSchema.parse(res.json());
    expect(report.analysis.findings).toEqual([]);
    expect(report.disclaimers.join()).toMatch(/No rule thresholds were exceeded/);
  });

  it("parses webpack stats and React profiler exports into the report data", async () => {
    const res = await post([
      fixtureFile("lighthouse/simulated-lighthouse-12-mobile.json"),
      fixtureFile("bundle/simulated-webpack-stats.json"),
      fixtureFile("profiler/simulated-profile-v5.json"),
    ]);
    const report = InvestigationReportSchema.parse(res.json());
    expect(report.data.files.map((f) => [f.detectedFormat, f.status])).toEqual([["lighthouse", "parsed"], ["bundle", "parsed"], ["react-profiler", "parsed"]]);
    expect(report.data.bundle[0]?.largestPackages[0]?.packageName).toBe("lodash");
    expect(report.data.reactProfiler[0]?.commitCount).toBe(3);
  });

  it("analyzes a HAR recording without leaking headers or query strings", async () => {
    const res = await post([fixtureFile("har/simulated-next-shop.har")]);
    const report = InvestigationReportSchema.parse(res.json());
    expect(report.data.files[0]).toMatchObject({ detectedFormat: "har", status: "parsed" });
    expect(report.analysis.analyzersRun).toContain("network");
    expect(report.analysis.findings.map((f) => f.id.replace(/-file-.*$/, "")).sort()).toEqual(
      ["har-document-ttfb", "har-duplicate-api", "har-failed-requests", "har-large-scripts", "har-slow-api", "har-third-party"],
    );
    expect(res.body).not.toMatch(/simulated-token|session=|abc123|user=42/);
  });

  it("merges validated AI explanations when requested", async () => {
    const provider: LLMProvider = {
      name: "test-double",
      model: "m",
      isLocal: true,
      generateJSON: async (req) => {
        const ids = [...req.user.matchAll(/"id": ?"([^"]+)"/g)].map((m) => m[1]!);
        return JSON.stringify({
          summary: "Several loading metrics are poor.",
          findings: ids.map((id) => ({ findingId: id, explanation: "e", whyItMatters: "w", userImpact: "u", recommendation: "r" })),
          priorityOrder: [{ findingId: ids[1], rationale: "Do this first." }],
        });
      },
    };
    const res = await post([fixtureFile("lighthouse/simulated-lighthouse-12-mobile.json"), { name: "useAI", content: "true" }], provider);
    const report = InvestigationReportSchema.parse(res.json());
    expect(report.ai).toMatchObject({ status: "completed", provider: "test-double", summary: "Several loading metrics are poor." });
    expect(report.analysis.findings.every((f) => f.ai)).toBe(true);
    expect(report.optimizationPlan[0]).toMatchObject({ rationaleSource: "ai", rationale: "Do this first." });
    expect(report.optimizationPlan.slice(1).every((p) => p.rationaleSource === "rules")).toBe(true);
  });

  it("does not call the AI provider when useAI is false", async () => {
    let called = false;
    const provider: LLMProvider = { name: "p", model: "m", isLocal: false, generateJSON: async () => { called = true; return "{}"; } };
    const res = await post([fixtureFile("lighthouse/simulated-lighthouse-12-mobile.json")], provider);
    expect(res.json().ai.status).toBe("not-requested");
    expect(called).toBe(false);
  });

  it.each([
    [[] as Part[], 400, "NO_FILES"],
    [[{ name: "files", filename: "notes.txt", content: "hi" }], 415, "UNSUPPORTED_FILE_TYPE"],
    [[{ name: "files", filename: "empty.json", content: "" }], 400, "EMPTY_FILE"],
    [[{ name: "files", filename: "big.json", content: Buffer.alloc(1.5 * 1024 * 1024, 32) }], 413, "FILE_TOO_LARGE"],
    [[{ name: "files", filename: "a.json", content: "{}" }, { name: "useAI", content: "maybe" }], 400, "INVALID_FIELDS"],
  ])("rejects bad uploads (%#)", async (parts, status, code) => {
    const res = await post(parts);
    expect(res.statusCode).toBe(status);
    expect(res.json().error.code).toBe(code);
  });

  it("enforces the file count limit", async () => {
    const f = fixtureFile("lighthouse/simulated-lighthouse-12-desktop-fast.json");
    const res = await post([f, f, f, f]);
    expect(res.statusCode).toBe(413);
  });

  it("requires multipart content", async () => {
    app = await buildApp(config, { provider: null, logger: false });
    const res = await app.inject({ method: "POST", url: "/api/analyze", payload: { a: 1 } });
    expect(res.statusCode).toBe(415);
  });
});

describe("helpers", () => {
  it("sanitizes path-like file names", () => {
    expect(sanitizeFileName("../../etc/passwd.json")).toBe("passwd.json");
    expect(sanitizeFileName("C:\\x\\..\\report<script>.json")).toBe("report_script_.json");
    expect(sanitizeFileName(".env")).toBe("env");
  });

  it("allows only configured extension origins", () => {
    expect(isAllowedOrigin(undefined, [], "production")).toBe(true);
    expect(isAllowedOrigin("chrome-extension://abc", ["abc"], "production")).toBe(true);
    expect(isAllowedOrigin("chrome-extension://evil", ["abc"], "production")).toBe(false);
    expect(isAllowedOrigin("http://localhost:5173", [], "production")).toBe(false);
    expect(isAllowedOrigin("http://localhost:5173", [], "development")).toBe(true);
    expect(isAllowedOrigin("https://evil.example", [], "development")).toBe(false);
  });
});

describe("configuration", () => {
  it("validates environment variables", () => {
    expect(() => loadConfig({ AI_PROVIDER: "gemini" })).toThrow(/GEMINI_API_KEY/);
    expect(() => loadConfig({ AI_PROVIDER: "magic" })).toThrow(/AI_PROVIDER/);
    expect(loadConfig({ AI_API_KEY: "", ALLOWED_EXTENSION_IDS: "a, b" }).env).toMatchObject({ AI_API_KEY: undefined, ALLOWED_EXTENSION_IDS: ["a", "b"], AI_PROVIDER: "none" });
  });

  it("the committed sample response matches the report schema", () => {
    const sample = JSON.parse(readFileSync(fileURLToPath(new URL("../../../docs/sample-investigation-response.json", import.meta.url)), "utf8"));
    expect(InvestigationReportSchema.safeParse(sample).success).toBe(true);
  });
});
