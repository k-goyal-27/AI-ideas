import { z } from "zod";
import { FormFactorSchema } from "./common.js";

/*
 * Normalized, tool-independent metric models.
 * Every field that a report might not contain is optional: adapters must leave
 * it undefined rather than inventing or estimating a value.
 */

const ResourceItemSchema = z.object({
  url: z.string(),
  totalBytes: z.number().nonnegative().optional(),
  wastedBytes: z.number().nonnegative().optional(),
  wastedPercent: z.number().nonnegative().optional(),
  wastedMs: z.number().nonnegative().optional(),
});
export type ResourceItem = z.infer<typeof ResourceItemSchema>;

export const OpportunitySchema = z.object({
  auditId: z.string(),
  title: z.string(),
  /** Savings as estimated by the reporting tool itself (not by this platform). */
  estimatedSavingsBytes: z.number().nonnegative().optional(),
  estimatedSavingsMs: z.number().nonnegative().optional(),
  items: z.array(ResourceItemSchema),
});
export type Opportunity = z.infer<typeof OpportunitySchema>;

// ---------------------------------------------------------------- Lighthouse

export const LighthouseMetricsSchema = z.object({
  fileId: z.string(),
  lighthouseVersion: z.string(),
  url: z.string().optional(),
  fetchTime: z.string().optional(),
  formFactor: FormFactorSchema.optional(),
  /** 0-100. */
  performanceScore: z.number().min(0).max(100).optional(),
  lcpMs: z.number().nonnegative().optional(),
  cls: z.number().nonnegative().optional(),
  fcpMs: z.number().nonnegative().optional(),
  tbtMs: z.number().nonnegative().optional(),
  speedIndexMs: z.number().nonnegative().optional(),
  lcpElement: z
    .object({
      selector: z.string().optional(),
      nodeLabel: z.string().optional(),
      snippet: z.string().optional(),
    })
    .optional(),
  unusedJavaScript: OpportunitySchema.optional(),
  renderBlockingResources: OpportunitySchema.optional(),
  imageOpportunities: z.array(OpportunitySchema),
  /** True when the run was recorded against a development build (metrics not representative). */
  developmentBuild: z.boolean().optional(),
});
export type LighthouseMetrics = z.infer<typeof LighthouseMetricsSchema>;

// ---------------------------------------------------------------- Bundle (planned: Phase 2)

export const BundleModuleSchema = z.object({
  name: z.string(),
  size: z.number().nonnegative(),
  packageName: z.string().optional(),
  chunks: z.array(z.string()),
});

export const BundleMetricsSchema = z.object({
  fileId: z.string(),
  bundler: z.string(),
  totalSizeBytes: z.number().nonnegative().optional(),
  chunks: z.array(
    z.object({
      id: z.string(),
      names: z.array(z.string()),
      sizeBytes: z.number().nonnegative(),
      initial: z.boolean().optional(),
    }),
  ),
  largestModules: z.array(BundleModuleSchema),
  duplicatePackages: z.array(z.object({ packageName: z.string(), versions: z.array(z.string()) })),
});
export type BundleMetrics = z.infer<typeof BundleMetricsSchema>;

// ---------------------------------------------------------------- React Profiler (planned: Phase 2)

export const ReactProfilerMetricsSchema = z.object({
  fileId: z.string(),
  exportVersion: z.number().optional(),
  commitCount: z.number().int().nonnegative(),
  commits: z.array(
    z.object({
      index: z.number().int(),
      durationMs: z.number().nonnegative(),
      timestampMs: z.number().optional(),
    }),
  ),
  components: z.array(
    z.object({
      name: z.string(),
      renderCount: z.number().int().nonnegative().optional(),
      totalDurationMs: z.number().nonnegative().optional(),
      maxDurationMs: z.number().nonnegative().optional(),
      /** Only populated when the export recorded "why did this render". */
      renderReasons: z.array(z.string()).optional(),
    }),
  ),
});
export type ReactProfilerMetrics = z.infer<typeof ReactProfilerMetricsSchema>;

// ---------------------------------------------------------------- Network / HAR

export const NetworkRequestSchema = z.object({
  /** Index in the HAR's `log.entries`, for evidence references. */
  index: z.number().int().nonnegative(),
  /** Already redacted: query strings and credentials removed. */
  url: z.string(),
  method: z.string(),
  /** 0 when the request never got a response (blocked, aborted, offline). */
  status: z.number().int(),
  /** Chrome's `_resourceType` (document, script, fetch, xhr, image, …), when present. */
  resourceType: z.string().optional(),
  /** Milliseconds since the first request in the recording. */
  startedAtMs: z.number().nonnegative().optional(),
  totalMs: z.number().nonnegative().optional(),
  dnsMs: z.number().nonnegative().optional(),
  connectMs: z.number().nonnegative().optional(),
  /** Time to first byte after the request was sent. */
  waitMs: z.number().nonnegative().optional(),
  transferSizeBytes: z.number().nonnegative().optional(),
  isDocument: z.boolean(),
  failed: z.boolean(),
  /** Served from a different site than the recorded page (e.g. youtube.com, google-analytics.com). */
  thirdParty: z.boolean().optional(),
  /** Made by a development server's tooling (hot reload, error overlay), not by the app; never in production. */
  devTooling: z.boolean().optional(),
});
export type NetworkRequest = z.infer<typeof NetworkRequestSchema>;

export const NetworkMetricsSchema = z.object({
  fileId: z.string(),
  /** The recorded page (the first document request), redacted. */
  pageUrl: z.string().optional(),
  creator: z.string().optional(),
  /** The page's own site (registrable domain, e.g. example.com); its subdomains count as first-party. */
  firstPartySite: z.string().optional(),
  /** Other hosts that serve the app's own API, recognised because their paths match API calls in the uploaded source. */
  apiHosts: z.array(z.string()).optional(),
  /** How firstPartySite was determined. "most-requests" is a guess, used when the page load was not recorded. */
  firstPartySource: z.enum(["document", "page-title", "most-requests"]).optional(),
  requestCount: z.number().int().nonnegative(),
  totalTransferBytes: z.number().nonnegative().optional(),
  /** Present when the recording contains dev-server tooling requests, i.e. it was made against `next dev` / `vite`. */
  devServer: z
    .object({
      tool: z.enum(["nextjs", "vite", "webpack"]),
      requestCount: z.number().int().nonnegative(),
      /** Requests from the Next.js error overlay resolving stack frames: the page logged errors while recording. */
      errorOverlayRequests: z.number().int().nonnegative(),
    })
    .optional(),
  requests: z.array(NetworkRequestSchema),
  /** Same method and full URL (query included) requested more than once; `url` is redacted. */
  repeatedRequests: z.array(
    z.object({
      method: z.string(),
      url: z.string(),
      count: z.number().int(),
      resourceType: z.string().optional(),
      thirdParty: z.boolean().optional(),
      indexes: z.array(z.number().int()),
    }),
  ),
});
export type NetworkMetrics = z.infer<typeof NetworkMetricsSchema>;

// ---------------------------------------------------------------- Source code

/** Where in the uploaded source a fact was found. Paths are relative to the selected folder. */
const SourceLocationSchema = z.object({
  file: z.string(),
  line: z.number().int().positive(),
  /** Enclosing React component or function, when it can be determined. */
  component: z.string().optional(),
  /** The source line, trimmed and truncated. */
  snippet: z.string().optional(),
});
export type SourceLocation = z.infer<typeof SourceLocationSchema>;

/** A rule match found by static (AST) analysis. Always a *potential* issue until runtime evidence confirms it. */
export const SourcePatternSchema = SourceLocationSchema.extend({
  ruleId: z.string(),
  message: z.string(),
});
export type SourcePattern = z.infer<typeof SourcePatternSchema>;

export const SourceImageSchema = SourceLocationSchema.extend({
  tag: z.enum(["img", "Image"]),
  src: z.string().optional(),
  className: z.string().optional(),
  alt: z.string().optional(),
  loading: z.string().optional(),
  priority: z.boolean(),
  fetchPriority: z.string().optional(),
  /** The nearest package.json depends on next (relevant for monorepos mixing frameworks). */
  inNextApp: z.boolean(),
  runtime: z.enum(["client", "server", "unknown"]),
});
export type SourceImage = z.infer<typeof SourceImageSchema>;

export const SourceScriptSchema = SourceLocationSchema.extend({
  tag: z.enum(["script", "Script"]),
  src: z.string().optional(),
  async: z.boolean(),
  defer: z.boolean(),
  strategy: z.string().optional(),
});
export type SourceScript = z.infer<typeof SourceScriptSchema>;

export const SourceImportSchema = SourceLocationSchema.extend({
  packageName: z.string(),
  specifier: z.string(),
  kind: z.enum(["static", "dynamic", "require"]),
  /** default / namespace / named / side-effect */
  style: z.enum(["default", "namespace", "named", "side-effect", "dynamic"]),
  /**
   * Where the importing file runs:
   * server  - route handlers, API routes, middleware, "use server"/server-only files, build scripts
   * client  - "use client" files, Next.js pages-router pages, any file in a non-Next React app
   * unknown - e.g. App Router components without a directive (server unless imported by a client component)
   */
  runtime: z.enum(["client", "server", "unknown"]),
  /** True when the importing file is itself loaded lazily via import() (next/dynamic, React.lazy). */
  importerLoadedLazily: z.boolean(),
});
export type SourceImport = z.infer<typeof SourceImportSchema>;

/**
 * A browser-side HTTP call found in source: `fetch("/api/x")`, `axios.get(...)`, `useSWR(key)`,
 * or an axios-style config call `request({ url: "products/home" })`. Used to link HAR requests back
 * to the code that makes them.
 */
export const SourceApiCallSchema = SourceLocationSchema.extend({
  method: z.string(),
  /**
   * URL path with the query removed. `*` stands for one dynamic segment (`${id}`, `+ slug`).
   * Absolute patterns start with `/`; relative ones (`products/home`, used with an axios baseURL
   * or `${BASE_URL}/...`) match the end of a request path.
   */
  urlPattern: z.string(),
  /** True when the URL has dynamic segments (`*` in urlPattern). */
  dynamic: z.boolean(),
  /** The pattern is relative to an unknown base URL, so it matches the end of the request path. */
  relative: z.boolean().default(false),
  /** The call runs as part of a useEffect/useLayoutEffect callback. */
  inEffect: z.boolean(),
  /** Dependency array of that effect: missing, `[]`, or with items. */
  effectDeps: z.enum(["none", "empty", "some"]).optional(),
  runtime: z.enum(["client", "server", "unknown"]),
  /** Name of the function that contains the call (e.g. `getCategories`), when it has one. */
  function: z.string().optional(),
  /** Components that reach this call through wrapper functions and hooks (up to a few levels). */
  usedBy: z.array(SourceLocationSchema).default([]),
  /** The chain goes through a caching data hook (useQuery, useSWR), which dedupes by key. */
  viaQueryCache: z.boolean().default(false),
});
export type SourceApiCall = z.infer<typeof SourceApiCallSchema>;

export const SourceCodeAnalysisSchema = z.object({
  fileId: z.string(),
  projectName: z.string().optional(),
  framework: z.enum(["react", "nextjs", "unknown"]),
  frameworkEvidence: z.string().optional(),
  nextRouter: z.enum(["app", "pages", "both"]).optional(),
  filesAnalyzed: z.number().int().nonnegative(),
  filesSkipped: z.number().int().nonnegative(),
  parseErrors: z.array(z.string()),
  dependencies: z.record(z.string(), z.string()),
  /** Imports of packages that are known to be large (from a curated list). */
  heavyImports: z.array(SourceImportSchema),
  images: z.array(SourceImageSchema),
  scripts: z.array(SourceScriptSchema),
  patterns: z.array(SourcePatternSchema),
  /** Browser-side API calls with a static URL (or URL prefix). */
  apiCalls: z.array(SourceApiCallSchema).default([]),
  config: z.object({ imagesUnoptimized: z.boolean().optional() }),
});
export type SourceCodeAnalysis = z.infer<typeof SourceCodeAnalysisSchema>;
