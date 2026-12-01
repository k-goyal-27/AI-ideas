import type { NetworkMetrics, NetworkRequest, SourceApiCall, SourceCodeAnalysis, SourceLocation } from "@afi/shared-types";

/**
 * Links HAR requests to the source lines that make them. Matching is on method + path only
 * (redacted HAR URLs have no query), so it is deterministic and never guesses from fuzzy names.
 */

export interface CallSite extends SourceApiCall {
  /** fileId of the source bundle the call was found in. */
  fileId: string;
}

/** `https://shop.example.com/api/products?[REDACTED]` → `/api/products`. */
export function requestPath(url: string): string | undefined {
  const clean = url.replace("?[REDACTED]", "");
  let path: string;
  try {
    path = new URL(clean).pathname;
  } catch {
    if (!clean.startsWith("/")) return undefined;
    path = clean.split(/[?#]/)[0]!;
  }
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

const patternCache = new Map<string, RegExp>();

/** `/api/items/*` → ^/api/items/[^/]+$ ; relative `products/home` → (^|/)products/home$ */
function patternRegex(call: Pick<SourceApiCall, "urlPattern" | "relative">): RegExp {
  const key = `${call.relative ? "r" : "a"}:${call.urlPattern}`;
  let re = patternCache.get(key);
  if (!re) {
    const body = call.urlPattern.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+");
    re = new RegExp(call.relative ? `(?:^|/)${body}$` : `^${body}$`);
    patternCache.set(key, re);
  }
  return re;
}

/** Length of the static part of a pattern: longer is more specific. */
const specificity = (c: SourceApiCall) => c.urlPattern.replace(/\*/g, "").length + (c.relative ? 0 : 1000);

/** True when a pattern is distinctive enough to prove that a host serves this app's API. */
function isDistinctive(c: SourceApiCall): boolean {
  const segments = c.urlPattern.split("/").filter((s) => s && s !== "*");
  return !c.relative || segments.length >= 2;
}

function matches(path: string, method: string, sources: SourceCodeAnalysis[]): CallSite[] {
  const out: CallSite[] = [];
  for (const src of sources) {
    for (const call of src.apiCalls ?? []) {
      if (call.method === method && patternRegex(call).test(path)) out.push({ ...call, fileId: src.fileId });
    }
  }
  if (out.length < 2) return out;
  // `products/*` and `products/home` both match /products/home: keep only the most specific.
  const best = Math.max(...out.map(specificity));
  return out.filter((c) => specificity(c) === best);
}

/** Source call sites that make this request: same method, and a path that fits the call's URL pattern. */
export function callSitesFor(request: Pick<NetworkRequest, "method" | "url" | "thirdParty">, sources: SourceCodeAnalysis[]): CallSite[] {
  if (request.thirdParty === true) return [];
  const path = requestPath(request.url);
  if (!path) return [];
  return matches(path, request.method.toUpperCase(), sources);
}

const API_TYPES = new Set(["fetch", "xhr"]);

function hostOf(url: string): string | undefined {
  try {
    return new URL(url.replace("?[REDACTED]", "")).host;
  } catch {
    return undefined;
  }
}

/**
 * The app's API often lives on another host than the page (localhost → api.example.com), so the HAR
 * adapter labels it third-party. When the uploaded source makes calls whose distinctive paths match
 * requests on such a host, that host is the app's own API: its requests are re-labelled first-party
 * and listed in `apiHosts`. Mutates `data.network` in place.
 */
export function markOwnApiHosts(network: NetworkMetrics[], sources: SourceCodeAnalysis[]): void {
  if (!sources.some((s) => s.apiCalls?.length)) return;
  for (const har of network) {
    const hosts = new Set<string>();
    for (const r of har.requests) {
      if (r.thirdParty !== true || !r.resourceType || !API_TYPES.has(r.resourceType)) continue;
      const path = requestPath(r.url);
      const host = hostOf(r.url);
      if (!path || !host || hosts.has(host)) continue;
      if (matches(path, r.method.toUpperCase(), sources).some(isDistinctive)) hosts.add(host);
    }
    if (!hosts.size) continue;
    for (const r of har.requests) {
      const host = hostOf(r.url);
      if (host && hosts.has(host)) r.thirdParty = false;
    }
    for (const r of har.repeatedRequests) {
      const host = hostOf(r.url);
      if (host && hosts.has(host)) r.thirdParty = false;
    }
    har.apiHosts = [...hosts].sort();
  }
}

/** Evidence line in the format the extension renders as a file chip: `file:line (Component) → code`. */
export function callSiteEvidence(site: SourceLocation): string {
  return `${site.file}:${site.line}${site.component ? ` (${site.component})` : ""}${site.snippet ? ` → ${site.snippet}` : ""}`;
}

/** Code lines for a call site: the call itself, then the components that reach it through wrappers and hooks. */
export function callSiteLines(site: SourceApiCall, maxUsedBy = 3): string[] {
  const lines = [callSiteEvidence(site)];
  if (site.usedBy?.length) {
    lines.push(`${site.function ? `${site.function}()` : "This call"} is used by ${site.usedBy.length === 1 ? "this component" : `${site.usedBy.length} components`}${site.viaQueryCache ? " (through a React Query/SWR hook)" : ""}:`);
    lines.push(...site.usedBy.slice(0, maxUsedBy).map(callSiteEvidence));
    if (site.usedBy.length > maxUsedBy) lines.push(`…and ${site.usedBy.length - maxUsedBy} more.`);
  }
  return lines;
}

/**
 * A short, deterministic explanation of why a request repeats, based only on how the call sites are written.
 * Worded as "likely" because static code cannot prove how often a component mounts.
 */
export function likelyRepeatCause(sites: CallSite[], count: number): string {
  const site = sites[0]!;
  const users = new Set(sites.flatMap((s) => (s.usedBy ?? []).map((u) => `${u.file}:${u.component ?? u.line}`)));
  const direct = new Set(sites.filter((s) => !(s.usedBy ?? []).length).map((s) => `${s.file}:${s.component ?? s.line}`));
  const components = users.size + direct.size;

  if (sites.some((s) => s.viaQueryCache)) {
    return `Likely cause: ${components > 1 ? `${components} components read this data through a React Query/SWR hook. The cache shares one request per key, so ${count} requests usually mean` : "the data goes through a React Query/SWR hook, so repeated requests usually mean"} the query keys differ between callers, the data is refetched on mount or focus because staleTime is 0, or a server prefetch is followed by a client refetch. Check the hook's queryKey and staleTime.`;
  }
  if (components > 1) {
    return `Likely cause: ${components} components call this endpoint separately. Share one request (SWR or TanStack Query dedupe it), or fetch once in a parent and pass the data down.`;
  }
  const who = site.usedBy?.[0]?.component ?? site.component ?? (site.function ? `${site.function}()` : "this component");
  if (!site.inEffect) {
    return site.function && !/^[A-Z]/.test(site.function)
      ? `Likely cause: ${who} calls ${site.function}() more than once during the page load (for example on every render or remount). Cache the result or move the call into a data-fetching hook.`
      : `Likely cause: the request is made directly in the body of ${who}, so it runs on every render. Move it into an effect, a data-fetching hook, or the server.`;
  }
  switch (site.effectDeps) {
    case "none":
      return `Likely cause: the useEffect in ${who} has no dependency array, so it fetches again after every render.`;
    case "some":
      return `Likely cause: the useEffect in ${who} re-runs whenever one of its dependencies changes. Check for objects, arrays or functions recreated on each render.`;
    default:
      return `Likely cause: the useEffect in ${who} runs once per mount, so ${who} was mounted ${count} times (a changing key, conditional rendering, or a parent remounting it). In development, React StrictMode also runs effects twice.`;
  }
}
