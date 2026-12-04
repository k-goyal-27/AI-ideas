/* eslint-disable @typescript-eslint/no-explicit-any */
import { LIVE_FILE_PREFIX, LIVE_SCRIPTS_KIND, type LiveScript, type LiveScriptsFile } from "@afi/shared-types";
import type { CdpTransport } from "./cdp";
import { buildHar, NetworkCollector } from "./har-builder";
import { REACT_RECORDER_SOURCE } from "./react-hook";
import { attributeToSources, type FunctionCoverage, type ParsedScript, type SourceMapJson, toLiveScript, unusedMask } from "./script-usage";

const MAX_SCRIPTS = 20_000;
/** Source maps are fetched for the largest files only; small ones change little and each costs a request. */
const MAX_SOURCE_MAPS = 40;
const MAX_SOURCE_MAP_BYTES = 40 * 1048576;
/** Under the API's default 25 MB upload limit, with room to spare. */
export const MAX_REACT_EXPORT_BYTES = 20 * 1048576;

export interface RecordingProgress {
  requests: number;
  scripts: number;
  reactDetected: boolean;
  reactCommits: number;
  navigations: number;
  pageUrl?: string;
}

export interface RecordingResult {
  files: File[];
  pageUrl?: string;
  warnings: string[];
}

/**
 * Records one page session over the DevTools Protocol:
 * reloads the page with the cache off, then collects network requests, which scripts ran and how much
 * of each (V8 block coverage), and every React commit (through an injected DevTools hook), until stopped.
 */
export class LiveRecorder {
  private readonly network = new NetworkCollector();
  private readonly scripts = new Map<string, ParsedScript>();
  private unsubscribe?: () => void;
  private hookId?: string;
  private mainFrameId?: string;
  private pageUrl?: string;
  private navigations = 0;
  private loaded = false;
  private loadTime?: number;
  private contentLoadTime?: number;
  private accepting = false;
  private startedAt = 0;
  /** Chrome may refuse some domains to extensions (Chrome 158 refuses Profiler); each feature degrades on its own. */
  private coverage = false;
  private scriptsTracked = false;

  constructor(
    private readonly cdp: CdpTransport,
    private readonly options: { creatorVersion: string },
  ) {}

  async start(): Promise<void> {
    const { cdp } = this;
    this.unsubscribe = cdp.onEvent((method, params) => this.handle(method, params));
    await cdp.send("Page.enable");
    await cdp.send("Network.enable", { maxPostDataSize: 0 });
    this.scriptsTracked = await optional(cdp.send("Debugger.enable"));
    // A `debugger;` statement in the page must not freeze it while we are attached.
    if (this.scriptsTracked) this.scriptsTracked = await optional(cdp.send("Debugger.setSkipAllPauses", { skip: true }));
    this.coverage = await optional(cdp.send("Profiler.enable"));
    const tree = await cdp.send("Page.getFrameTree");
    this.mainFrameId = tree.frameTree.frame.id;
    this.hookId = (await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: REACT_RECORDER_SOURCE })).identifier;
    // A cold load, as a first-time visitor sees it. The cache is turned back on after the load event.
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (this.coverage) this.coverage = await optional(cdp.send("Profiler.startPreciseCoverage", { callCount: false, detailed: true }));
    // Everything before this point belongs to the page as it was before the reload.
    this.accepting = true;
    this.startedAt = Date.now();
    await cdp.send("Page.reload", { ignoreCache: true });
  }

  private handle(method: string, p: any): void {
    if (!this.accepting) return;
    if (method.startsWith("Network.")) {
      this.network.handle(method, p);
      return;
    }
    switch (method) {
      case "Page.frameNavigated":
        if (!p.frame?.parentId) {
          this.navigations += 1;
          this.pageUrl = p.frame.url;
          this.mainFrameId = p.frame.id;
        }
        break;
      case "Page.domContentEventFired":
        this.contentLoadTime ??= p.timestamp;
        break;
      case "Page.loadEventFired":
        if (!this.loaded) {
          this.loaded = true;
          this.loadTime = p.timestamp;
          void this.cdp.send("Network.setCacheDisabled", { cacheDisabled: false }).catch(() => undefined);
        }
        break;
      case "Debugger.scriptParsed": {
        // Scripts of the page before the reload are reported when the debugger is enabled: skip them.
        if (this.navigations === 0 || this.scripts.size >= MAX_SCRIPTS) return;
        const url: string = p.url ?? "";
        if (!url || url.startsWith("chrome-extension://") || url.startsWith("chrome://")) return;
        this.scripts.set(p.scriptId, {
          scriptId: p.scriptId,
          url,
          length: typeof p.length === "number" ? p.length : -1,
          sourceMapURL: p.sourceMapURL || undefined,
          initial: !this.loaded,
          inline: !p.hasSourceURL && url === this.pageUrl,
        });
        break;
      }
    }
  }

  async progress(): Promise<RecordingProgress> {
    const react = await this.evaluate("window.__AFI_REACT__ ? window.__AFI_REACT__.stats() : null").catch(() => null);
    return {
      requests: this.network.entries.length,
      scripts: this.scripts.size,
      reactDetected: react?.reactDetected === true,
      reactCommits: typeof react?.commits === "number" ? react.commits : 0,
      navigations: this.navigations,
      pageUrl: this.pageUrl,
    };
  }

  async stop(): Promise<RecordingResult> {
    const warnings: string[] = [];
    try {
      const reactJson: string | null = await this.evaluate(
        "window.__AFI_REACT__ ? (window.__AFI_REACT__.stop(), JSON.stringify(window.__AFI_REACT__.export())) : null",
      ).catch(() => null);
      const reactStats = await this.evaluate("window.__AFI_REACT__ ? window.__AFI_REACT__.stats() : null").catch(() => null);
      const coverage: { result: { scriptId: string; functions: FunctionCoverage[] }[] } = this.coverage
        ? await this.cdp.send("Profiler.takePreciseCoverage").catch(() => ({ result: [] }))
        : { result: [] };
      this.accepting = false;

      const scripts = await this.buildScripts(coverage.result);
      const host = hostOf(this.pageUrl);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const files: File[] = [];

      const first = this.network.entries.find((e) => Number.isFinite(e.startTime));
      const har = buildHar(this.network.entries, {
        pageUrl: this.pageUrl,
        creatorVersion: this.options.creatorVersion,
        onLoadMs: first && this.loadTime ? (this.loadTime - first.startTime) * 1000 : undefined,
        onContentLoadMs: first && this.contentLoadTime ? (this.contentLoadTime - first.startTime) * 1000 : undefined,
      });
      files.push(jsonFile(`${LIVE_FILE_PREFIX}network-${host}-${stamp}.har`, har));

      if (scripts.length) {
        const usage: LiveScriptsFile = {
          kind: LIVE_SCRIPTS_KIND,
          version: 1,
          pageUrl: this.pageUrl,
          recordedAt: new Date(this.startedAt).toISOString(),
          durationMs: Date.now() - this.startedAt,
          scripts,
        };
        files.push(jsonFile(`${LIVE_FILE_PREFIX}scripts-${host}-${stamp}.json`, usage));
      }

      if (reactJson && reactStats?.reactDetected) {
        if (reactStats.commits > 0) {
          const fitted = fitReactExport(reactJson, MAX_REACT_EXPORT_BYTES);
          if (fitted.trimmed > 0) {
            warnings.push(`The React recording was too large to upload, so the last ${fitted.trimmed} commit(s) were left out. Record a shorter session to keep them.`);
          }
          files.push(new File([fitted.json], `${LIVE_FILE_PREFIX}react-renders-${host}-${stamp}.json`, { type: "application/json" }));
        }
        else warnings.push("React was found, but it did not render anything while recording.");
      } else {
        warnings.push("No React app was found on this page, so there is no render recording.");
      }
      if (!this.scriptsTracked) {
        warnings.push("This browser did not allow the extension to list the page's scripts, so there is no bundle breakdown. Network and React data are complete.");
      } else if (!this.coverage) {
        warnings.push("This version of Chrome does not let extensions measure which code ran, so unused-code figures are not available. Script sizes and packages are still recorded.");
      }
      if (this.navigations > 1) {
        warnings.push(`The page navigated ${this.navigations - 1} time(s) while recording. React renders from before the last full page load are not included.`);
      }
      return { files, pageUrl: this.pageUrl, warnings };
    } finally {
      await this.teardown();
    }
  }

  async cancel(): Promise<void> {
    await this.evaluate("window.__AFI_REACT__ && window.__AFI_REACT__.stop()").catch(() => undefined);
    await this.teardown();
  }

  private async teardown(): Promise<void> {
    this.accepting = false;
    this.unsubscribe?.();
    const quiet = (p: Promise<unknown>) => p.catch(() => undefined);
    await quiet(this.cdp.send("Network.setCacheDisabled", { cacheDisabled: false }));
    if (this.hookId) await quiet(this.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: this.hookId }));
    if (this.coverage) await quiet(this.cdp.send("Profiler.stopPreciseCoverage"));
    if (this.scriptsTracked) await quiet(this.cdp.send("Debugger.disable"));
    await this.cdp.detach();
  }

  private async buildScripts(coverage: { scriptId: string; functions: FunctionCoverage[] }[]): Promise<LiveScript[]> {
    const byScript = new Map(coverage.map((c) => [c.scriptId, c.functions]));
    const transfer = new Map<string, number>();
    for (const e of this.network.entries) {
      if (e.resourceType === "script" && e.encodedDataLength !== undefined && !transfer.has(e.url)) transfer.set(e.url, e.encodedDataLength);
    }

    const out: { parsed: ParsedScript; live: LiveScript; mask?: Uint8Array }[] = [];
    for (const parsed of this.scripts.values()) {
      if (parsed.length < 0) {
        const src = await this.scriptSource(parsed.scriptId);
        if (src === undefined) continue;
        parsed.length = src.length;
      }
      const functions = byScript.get(parsed.scriptId);
      const mask = functions ? unusedMask(parsed.length, functions) : undefined;
      out.push({ parsed, live: toLiveScript(parsed, mask, transfer.get(parsed.url)), mask });
    }

    // Break the largest bundled files down into modules with their source maps.
    const mapped = out
      .filter((s) => s.live.kind === "file" && !s.live.module && s.parsed.sourceMapURL)
      .sort((a, b) => b.live.sizeBytes - a.live.sizeBytes)
      .slice(0, MAX_SOURCE_MAPS);
    for (const s of mapped) {
      try {
        const map = await this.loadSourceMap(s.parsed);
        if (Array.isArray(map.sections)) throw new Error("indexed source maps are not supported");
        const source = await this.scriptSource(s.parsed.scriptId);
        if (source === undefined) throw new Error("script source unavailable");
        s.live.sources = attributeToSources(source, map, s.mask);
      } catch (err) {
        s.live.sourceMapError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
      }
    }
    return out.map((s) => s.live);
  }

  private async scriptSource(scriptId: string): Promise<string | undefined> {
    const res = await this.cdp.send("Debugger.getScriptSource", { scriptId }).catch(() => null);
    return typeof res?.scriptSource === "string" ? res.scriptSource : undefined;
  }

  private async loadSourceMap(s: ParsedScript): Promise<SourceMapJson> {
    const ref = s.sourceMapURL!;
    let text: string;
    if (ref.startsWith("data:")) {
      const comma = ref.indexOf(",");
      const meta = ref.slice(5, comma);
      const payload = ref.slice(comma + 1);
      text = meta.includes(";base64") ? new TextDecoder().decode(base64ToBytes(payload)) : decodeURIComponent(payload);
    } else {
      text = await this.fetchAsPage(new URL(ref, s.url).toString());
    }
    return JSON.parse(text) as SourceMapJson;
  }

  /** Fetches a URL the way the page would (its origin and cookies), so dev servers need no CORS setup. */
  private async fetchAsPage(url: string): Promise<string> {
    try {
      const { resource } = await this.cdp.send("Network.loadNetworkResource", {
        frameId: this.mainFrameId,
        url,
        options: { disableCache: false, includeCredentials: true },
      });
      if (!resource?.success || !resource.stream) throw new Error(`HTTP ${resource?.httpStatusCode ?? resource?.netErrorName ?? "error"}`);
      return await this.readStream(resource.stream);
    } catch (first) {
      const text = await this.evaluate(
        `fetch(${JSON.stringify(url)}, { credentials: "include" }).then((r) => (r.ok ? r.text() : null)).catch(() => null)`,
        true,
      ).catch(() => null);
      if (typeof text === "string") return text;
      throw new Error(`source map not reachable (${first instanceof Error ? first.message : "error"})`);
    }
  }

  private async readStream(handle: string): Promise<string> {
    const chunks: Uint8Array[] = [];
    let text = "";
    let total = 0;
    try {
      for (;;) {
        const r = await this.cdp.send("IO.read", { handle, size: 1048576 });
        if (r.base64Encoded) {
          const bytes = base64ToBytes(r.data);
          chunks.push(bytes);
          total += bytes.length;
        } else {
          text += r.data;
          total += r.data.length;
        }
        if (total > MAX_SOURCE_MAP_BYTES) throw new Error("source map is too large");
        if (r.eof) break;
      }
    } finally {
      await this.cdp.send("IO.close", { handle }).catch(() => undefined);
    }
    if (!chunks.length) return text;
    const all = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      all.set(c, offset);
      offset += c.length;
    }
    return new TextDecoder().decode(all);
  }

  private async evaluate(expression: string, awaitPromise = false): Promise<any> {
    const res = await this.cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.text ?? "evaluation failed");
    return res.result?.value;
  }
}

async function optional(command: Promise<unknown>): Promise<boolean> {
  try {
    await command;
    return true;
  } catch {
    return false;
  }
}

/** Chrome reports refusals as JSON (`{"code":-32601,"message":"'X' wasn't found"}`); turn them into a sentence. */
export function describeCdpError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { code?: number; message?: string };
    const method = parsed.message?.match(/'([\w.]+)'/)?.[1];
    if (parsed.code === -32601 && method) return `this browser does not allow extensions to use ${method}`;
    if (parsed.message) return parsed.message;
  } catch {
    // not JSON
  }
  return raw;
}

function jsonFile(name: string, value: unknown): File {
  return new File([JSON.stringify(value)], name, { type: "application/json" });
}

function hostOf(url: string | undefined): string {
  try {
    return new URL(url ?? "").host.replace(/[^a-z0-9.-]/gi, "-") || "page";
  } catch {
    return "page";
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Drops the latest commits until the export fits in `maxBytes`, counting them as dropped.
 * The first commits are kept: they hold the page load, which matters most.
 */
export function fitReactExport(json: string, maxBytes: number): { json: string; trimmed: number } {
  if (json.length <= maxBytes) return { json, trimmed: 0 };
  const data = JSON.parse(json) as any;
  const root = data.dataForRoots?.[0];
  const commits: unknown[] | undefined = root?.commitData;
  if (!Array.isArray(commits) || commits.length === 0) return { json, trimmed: 0 };
  const total = commits.length;
  const alreadyDropped = Number(data._afi?.droppedCommits) || 0;
  let keep = total;
  let out = json;
  while (out.length > maxBytes && keep > 1) {
    // Shrink in proportion to the overshoot, with a 5% margin, so this settles in a few passes.
    keep = Math.max(1, Math.min(keep - 1, Math.floor(keep * (maxBytes / out.length) * 0.95)));
    root.commitData = commits.slice(0, keep);
    if (data._afi) data._afi.droppedCommits = alreadyDropped + (total - keep);
    out = JSON.stringify(data);
  }
  return { json: out, trimmed: total - keep };
}
