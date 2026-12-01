/**
 * Command-line runner: analyze a local project folder (and optionally a Lighthouse report)
 * with the same pipeline as the API, and print the prioritized findings.
 *
 *   pnpm analyze <project-folder> [lighthouse-report.json] [recording.har] [--ai]
 *
 * The folder is filtered with the same rules as the extension (no node_modules, build output,
 * .env, keys or tests), parsed, and never executed.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDefaultAnalysisEngine } from "@afi/analysis-engine";
import { createDefaultAdapterRegistry, type UploadedFile } from "@afi/data-adapters";
import { SOURCE_BUNDLE_FILE_SUFFIX } from "@afi/shared-types";
import { bundleFromDirectory, scanSource } from "@afi/source-scanner";
import { providerFromEnv } from "../src/ai/provider-factory.js";
import { loadConfig } from "../src/config/env.js";
import { InvestigationService } from "../src/services/investigation.service.js";

const args = process.argv.slice(2);
const useAI = args.includes("--ai");
const [folder, ...reports] = args.filter((a) => !a.startsWith("--"));
if (!folder) {
  console.error("Usage: pnpm analyze <project-folder> [lighthouse-report.json] [recording.har] [--ai]");
  process.exit(1);
}
const base = process.env.INIT_CWD ?? process.cwd();
const encoder = new TextEncoder();
const files: UploadedFile[] = [];

const bundle = bundleFromDirectory(resolve(base, folder));
const bundleBytes = encoder.encode(JSON.stringify(bundle));
files.push({ id: "source", name: `${bundle.rootName}${SOURCE_BUNDLE_FILE_SUFFIX}`, size: bundleBytes.byteLength, buffer: bundleBytes });
for (const [i, report] of reports.entries()) {
  const buf = new Uint8Array(readFileSync(resolve(base, report)));
  const name = report.toLowerCase().endsWith(".har") ? "recording.har" : "lighthouse.json";
  files.push({ id: `report-${i + 1}`, name, size: buf.byteLength, buffer: buf });
}

const config = loadConfig();
const service = new InvestigationService(
  createDefaultAdapterRegistry({ sourceScanner: scanSource }),
  createDefaultAnalysisEngine(),
  useAI ? providerFromEnv(config.env) : null,
);
const report = await service.investigate(files, { useAI });

const c = { dim: "\x1b[2m", bold: "\x1b[1m", reset: "\x1b[0m", critical: "\x1b[31m", high: "\x1b[33m", medium: "\x1b[93m", low: "\x1b[36m" };
const p = report.data.project;
console.log(`\n${c.bold}${p.name ?? bundle.rootName}${c.reset}  ${p.framework}${p.url ? `  ${p.url}` : ""}`);
console.log(`${c.dim}${bundle.files.length} source files read · skipped ${bundle.skipped.ignoredDirectories} folders, ${bundle.skipped.ignoredFiles} other files${c.reset}`);
for (const f of report.data.files) if (f.messages.length) console.log(`${c.dim}${f.name}: ${f.messages.join(" ")}${c.reset}`);
if (report.ai.status === "failed") console.log(`\nAI: ${report.ai.error}`);
if (report.ai.summary) console.log(`\n${c.bold}AI summary:${c.reset} ${report.ai.summary}`);

const byId = new Map(report.analysis.findings.map((f) => [f.id, f]));
console.log(`\n${c.bold}Fix in this order (${report.optimizationPlan.length} findings):${c.reset}`);
for (const item of report.optimizationPlan) {
  const f = byId.get(item.findingId)!;
  const color = c[f.severity];
  console.log(`\n${String(item.rank).padStart(2)}. ${color}[${f.severity.toUpperCase()}]${c.reset} ${c.bold}${f.title}${c.reset} ${c.dim}(${f.status}, ${Math.round(f.confidence * 100)}%)${c.reset}`);
  for (const e of f.evidence.slice(0, 6)) console.log(`     ${c.dim}•${c.reset} ${e}`);
  console.log(`     → ${f.ai?.recommendation ?? f.recommendation}`);
}
console.log(`\n${c.dim}${report.disclaimers.join("\n")}${c.reset}\n`);
