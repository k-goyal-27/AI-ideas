/* eslint-disable @typescript-eslint/no-explicit-any */

/*
 * Builds a HAR 1.2 log from Chrome DevTools Protocol `Network.*` events.
 *
 * Only what the HAR adapter reads is kept: URL, method, status, resource type, timings and sizes.
 * Headers, cookies, post data and response bodies are never copied, so they can never be uploaded.
 */

export interface NetworkEntry {
  requestId: string;
  url: string;
  method: string;
  resourceType?: string;
  /** Monotonic seconds (CDP `timestamp`). */
  startTime: number;
  /** Wall-clock seconds since epoch (CDP `wallTime`). */
  wallTime: number;
  status?: number;
  statusText?: string;
  protocol?: string;
  mimeType?: string;
  timing?: any;
  endTime?: number;
  encodedDataLength?: number;
  fromCache?: "memory" | "disk";
  failed?: boolean;
  errorText?: string;
}

/** Collects Network.* events into entries, closing an entry on every redirect hop. */
export class NetworkCollector {
  readonly entries: NetworkEntry[] = [];
  private readonly open = new Map<string, NetworkEntry>();

  handle(method: string, p: any): void {
    switch (method) {
      case "Network.requestWillBeSent": {
        const prev = this.open.get(p.requestId);
        if (prev && p.redirectResponse) {
          this.applyResponse(prev, p.redirectResponse);
          prev.endTime = p.timestamp;
          prev.encodedDataLength ??= p.redirectResponse.encodedDataLength;
        }
        const entry: NetworkEntry = {
          requestId: p.requestId,
          url: p.request?.url ?? "",
          method: p.request?.method ?? "GET",
          resourceType: typeof p.type === "string" ? p.type.toLowerCase() : undefined,
          startTime: p.timestamp,
          wallTime: p.wallTime,
        };
        this.entries.push(entry);
        this.open.set(p.requestId, entry);
        break;
      }
      // WebSockets get no requestWillBeSent. Dev servers keep their hot-reload connection here
      // (/_next/webpack-hmr, vite, webpack-dev-server), which is how the HAR analyzer recognizes them.
      case "Network.webSocketCreated": {
        if (typeof p.url !== "string" || !p.url) break;
        const entry: NetworkEntry = { requestId: p.requestId, url: p.url, method: "GET", resourceType: "websocket", startTime: Number.NaN, wallTime: Number.NaN };
        this.entries.push(entry);
        this.open.set(p.requestId, entry);
        break;
      }
      case "Network.webSocketWillSendHandshakeRequest": {
        const e = this.open.get(p.requestId);
        if (e && Number.isNaN(e.startTime)) {
          e.startTime = p.timestamp;
          e.wallTime = p.wallTime;
        }
        break;
      }
      case "Network.webSocketHandshakeResponseReceived": {
        const e = this.open.get(p.requestId);
        if (e) {
          e.status = p.response?.status;
          e.statusText = p.response?.statusText;
          e.endTime = p.timestamp;
          this.open.delete(p.requestId);
        }
        break;
      }
      case "Network.requestServedFromCache": {
        const e = this.open.get(p.requestId);
        if (e) e.fromCache = "memory";
        break;
      }
      case "Network.responseReceived": {
        const e = this.open.get(p.requestId);
        if (e) {
          this.applyResponse(e, p.response);
          if (typeof p.type === "string") e.resourceType = p.type.toLowerCase();
        }
        break;
      }
      case "Network.loadingFinished": {
        const e = this.open.get(p.requestId);
        if (e) {
          e.endTime = p.timestamp;
          if (typeof p.encodedDataLength === "number") e.encodedDataLength = p.encodedDataLength;
          this.open.delete(p.requestId);
        }
        break;
      }
      case "Network.loadingFailed": {
        const e = this.open.get(p.requestId);
        if (e) {
          e.endTime = p.timestamp;
          e.failed = true;
          e.errorText = p.canceled ? "canceled" : p.blockedReason ? `blocked:${p.blockedReason}` : p.errorText;
          if (typeof p.type === "string") e.resourceType = p.type.toLowerCase();
          this.open.delete(p.requestId);
        }
        break;
      }
    }
  }

  private applyResponse(e: NetworkEntry, r: any): void {
    e.status = r.status;
    e.statusText = r.statusText;
    e.protocol = r.protocol;
    e.mimeType = r.mimeType;
    e.timing = r.timing;
    if (r.fromDiskCache) e.fromCache = "disk";
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export function buildHar(entries: NetworkEntry[], meta: { pageUrl?: string; creatorVersion: string; onLoadMs?: number; onContentLoadMs?: number }): object {
  const first = entries.find((e) => Number.isFinite(e.wallTime));
  const usable = entries.filter(
    (e) =>
      e.url &&
      !e.url.startsWith("chrome-extension:") &&
      // A socket is kept once its handshake is answered: it has a status and a start time, like Chrome's own HAR export.
      (e.resourceType !== "websocket" || (e.status !== undefined && Number.isFinite(e.startTime))) &&
      // Still open when recording stopped without a response (long polling, streams): no timing to report.
      (e.endTime !== undefined || e.status !== undefined),
  );
  return {
    log: {
      version: "1.2",
      creator: { name: "Perf Investigator live recording", version: meta.creatorVersion },
      pages: first
        ? [
            {
              id: "page_1",
              startedDateTime: new Date(first.wallTime * 1000).toISOString(),
              title: meta.pageUrl ?? first.url,
              pageTimings: { onContentLoad: meta.onContentLoadMs ?? -1, onLoad: meta.onLoadMs ?? -1 },
            },
          ]
        : [],
      entries: usable.map((e) => toHarEntry(e)),
    },
  };
}

function toHarEntry(e: NetworkEntry): object {
  const t = e.timing;
  const total = e.endTime !== undefined ? (e.endTime - e.startTime) * 1000 : -1;
  const span = (start: number, end: number) => (t && start >= 0 && end >= 0 ? round(end - start) : -1);
  let timings: Record<string, number> = { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 0, wait: -1, receive: -1 };
  if (t) {
    const firstPhase = [t.dnsStart, t.connectStart, t.sendStart].find((v: number) => v >= 0) ?? 0;
    // `timing` is relative to `requestTime`, which can be later than the request's own timestamp (queueing).
    const queued = (t.requestTime - e.startTime) * 1000;
    const headersEnd = t.receiveHeadersEnd;
    timings = {
      blocked: round(Math.max(0, queued + firstPhase)),
      dns: span(t.dnsStart, t.dnsEnd),
      connect: span(t.connectStart, t.connectEnd),
      ssl: span(t.sslStart, t.sslEnd),
      send: Math.max(0, span(t.sendStart, t.sendEnd)),
      wait: span(t.sendEnd, headersEnd),
      receive: e.endTime !== undefined ? round(Math.max(0, (e.endTime - t.requestTime) * 1000 - headersEnd)) : -1,
    };
  }
  return {
    startedDateTime: new Date(e.wallTime * 1000).toISOString(),
    time: total >= 0 ? round(total) : -1,
    request: { method: e.method, url: e.url, httpVersion: e.protocol ?? "", headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1 },
    response: {
      status: e.failed && e.status === undefined ? 0 : (e.status ?? 0),
      statusText: e.statusText ?? "",
      httpVersion: e.protocol ?? "",
      headers: [],
      cookies: [],
      content: { size: -1, mimeType: e.mimeType ?? "" },
      redirectURL: "",
      headersSize: -1,
      bodySize: -1,
      _transferSize: e.fromCache === "memory" ? 0 : (e.encodedDataLength ?? -1),
      ...(e.errorText ? { _error: e.errorText } : {}),
    },
    cache: {},
    timings,
    _resourceType: e.resourceType ?? "other",
    ...(e.fromCache ? { _fromCache: e.fromCache } : {}),
  };
}
