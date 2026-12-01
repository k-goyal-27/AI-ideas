import type {
  Framework,
  SourceCodeAnalysis,
  SourceImage,
  SourceImport,
  SourcePattern,
  SourceScript,
  SourceLocation,
} from "@afi/shared-types";
import ts from "typescript";
import { lookupHeavy, packageNameOf } from "@afi/shared-types";

export interface SourceFileInput {
  path: string;
  content: string;
}

export type ScanResult = Omit<SourceCodeAnalysis, "fileId">;

const SNIPPET_MAX = 160;

/**
 * Parses each file with the TypeScript compiler API (no type-checking, no execution) and
 * collects facts: heavy imports, image and script elements, and React anti-patterns.
 * Facts are evidence for analyzers; the scanner itself makes no severity judgements.
 */
export function scanSource(files: SourceFileInput[], options: { skippedCount?: number } = {}): ScanResult {
  const pkg = readRootPackageJson(files);
  const packages = readPackageDirs(files);
  const dependencies = { ...pkg.devDependencies, ...pkg.dependencies };
  const { framework, evidence } = detectFramework(dependencies);

  const result: ScanResult = {
    projectName: typeof pkg.name === "string" ? pkg.name : undefined,
    framework,
    frameworkEvidence: evidence,
    nextRouter: detectNextRouter(files, framework),
    filesAnalyzed: 0,
    filesSkipped: options.skippedCount ?? 0,
    parseErrors: [],
    dependencies,
    heavyImports: [],
    images: [],
    scripts: [],
    patterns: [],
    apiCalls: [],
    config: {},
  };

  const scans = new Map<string, FileScan>();
  for (const file of files) {
    if (/(^|\/)next\.config\.[cm]?[jt]s$/.test(file.path)) {
      result.config.imagesUnoptimized = detectImagesUnoptimized(file) ?? result.config.imagesUnoptimized;
    }
    if (!/\.[cm]?[jt]sx?$/.test(file.path)) continue;
    try {
      scans.set(file.path, scanFile(file, result, frameworkForFile(file.path, packages, framework)));
      result.filesAnalyzed += 1;
    } catch (err) {
      result.parseErrors.push(`${file.path}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const paths = new Set(files.map((f) => f.path));

  // Files loaded with import() are code-split: heavy imports inside them are the recommended pattern.
  const lazyFiles = new Set<string>();
  for (const [from, scan] of scans) {
    for (const spec of scan.dynamicImports) resolveLocal(from, spec, paths).forEach((p) => lazyFiles.add(p));
  }

  // Anything statically imported (transitively) by a client file is client code too.
  const clientFiles = new Set([...scans].filter(([, s]) => s.runtime === "client").map(([p]) => p));
  const queue = [...clientFiles];
  while (queue.length > 0) {
    const from = queue.pop()!;
    for (const spec of scans.get(from)?.staticImports ?? []) {
      for (const target of resolveLocal(from, spec, paths)) {
        if (!clientFiles.has(target) && scans.get(target)?.runtime !== "server") {
          clientFiles.add(target);
          queue.push(target);
        }
      }
    }
  }

  for (const imp of result.heavyImports) {
    if (lazyFiles.has(imp.file)) imp.importerLoadedLazily = true;
    if (imp.runtime === "unknown" && clientFiles.has(imp.file)) imp.runtime = "client";
  }
  for (const call of result.apiCalls) {
    if (call.runtime === "unknown" && clientFiles.has(call.file)) call.runtime = "client";
  }
  // Calls in route handlers and server components are server-to-server, not browser requests in a HAR.
  result.apiCalls = result.apiCalls.filter((c) => c.runtime !== "server");
  resolveUsedBy(result, scans);
  return result;
}

// ------------------------------------------------------------------ API call chains

const QUERY_HOOKS = /^(?:useQuery|useSuspenseQuery|useInfiniteQuery|useQueries|usePrefetchQuery|useSWR|useSWRImmutable|useSWRInfinite)$/;
const MAX_CHAIN_DEPTH = 4;
const MAX_USED_BY = 6;

interface Reference {
  location: SourceLocation;
  /** Named function that contains the reference (a component, hook or another wrapper). */
  enclosing?: string;
  inQueryHook: boolean;
}

/**
 * Follows wrapper functions and hooks up to the components that trigger each API call:
 * `request({ url })` in getReviews ← fetchReviewsData ← useReviewsData ← Footer, FooterBanner.
 * Only references to the same name in its own file, or in files that import that name, are followed.
 */
function resolveUsedBy(result: ScanResult, scans: Map<string, FileScan>): void {
  const memo = new Map<string, Reference[]>();
  for (const call of result.apiCalls) {
    if (!call.function || /^[A-Z]/.test(call.function)) continue; // already inside a component
    const usedBy: SourceLocation[] = [];
    const seen = new Set<string>();
    let viaQueryCache = false;
    let frontier = [{ name: call.function, file: call.file }];
    for (let depth = 0; depth < MAX_CHAIN_DEPTH && frontier.length > 0; depth++) {
      const next: { name: string; file: string }[] = [];
      for (const fn of frontier) {
        const key = `${fn.file}#${fn.name}`;
        if (!memo.has(key)) memo.set(key, referencesTo(fn.name, fn.file, scans));
        for (const ref of memo.get(key)!) {
          const at = `${ref.location.file}:${ref.location.line}`;
          if (seen.has(at)) continue;
          seen.add(at);
          if (ref.inQueryHook) viaQueryCache = true;
          if (ref.enclosing && /^[A-Z]/.test(ref.enclosing)) usedBy.push(ref.location);
          else if (ref.enclosing && ref.enclosing !== fn.name) next.push({ name: ref.enclosing, file: ref.location.file });
        }
      }
      frontier = next;
    }
    call.usedBy = usedBy.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line).slice(0, MAX_USED_BY);
    call.viaQueryCache = viaQueryCache;
  }
}

function referencesTo(name: string, declaredIn: string, scans: Map<string, FileScan>): Reference[] {
  const refs: Reference[] = [];
  const word = new RegExp(`\\b${name.replace(/[$]/g, "\\$")}\\b`);
  for (const [path, scan] of scans) {
    if (!word.test(scan.sf.text)) continue;
    if (path !== declaredIn && !importsName(scan.sf, name)) continue;
    if (scan.runtime === "server") continue; // route handlers and server-only code never run in the browser
    const visit = (node: ts.Node): void => {
      if (refs.length >= 50) return;
      if (ts.isIdentifier(node) && node.text === name && isReference(node)) {
        refs.push({
          location: locIn(path, scan, node),
          enclosing: enclosingFunctionName(node),
          inQueryHook: insideQueryHook(node),
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(scan.sf);
  }
  return refs;
}

function importsName(sf: ts.SourceFile, name: string): boolean {
  return sf.statements.some((st) => {
    if (!ts.isImportDeclaration(st) || !st.importClause || !ts.isStringLiteral(st.moduleSpecifier) || packageNameOf(st.moduleSpecifier.text)) return false;
    const clause = st.importClause;
    if (clause.name?.text === name) return true;
    return !!clause.namedBindings && ts.isNamedImports(clause.namedBindings) && clause.namedBindings.elements.some((e) => e.name.text === name);
  });
}

/** True when the identifier uses the name, rather than declaring, importing or exporting it. */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isParameter(p) || ts.isMethodDeclaration(p)) && p.name === id) return false;
  if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isExportSpecifier(p) || ts.isNamespaceImport(p)) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.name === id) return false;
  return true;
}

function insideQueryHook(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isCallExpression(current) && QUERY_HOOKS.test(calleeName(current.expression) ?? "")) return true;
    current = current.parent;
  }
  return false;
}

function locIn(path: string, scan: FileScan, node: ts.Node): SourceLocation {
  const { line } = scan.sf.getLineAndCharacterOfPosition(node.getStart(scan.sf));
  const text = (scan.lines[line] ?? "").trim();
  return {
    file: path,
    line: line + 1,
    component: enclosingComponent(node),
    snippet: text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 1)}…` : text || undefined,
  };
}

const RESOLVE_SUFFIXES = ["", ".tsx", ".ts", ".jsx", ".js", ".mjs", "/index.tsx", "/index.ts", "/index.jsx", "/index.js"];

/** Resolves `./Chart`, `../x/Chart` and the common `@/` alias (project root or src/) to known paths. */
function resolveLocal(from: string, specifier: string, paths: Set<string>): string[] {
  let bases: string[];
  if (specifier.startsWith("@/") || specifier.startsWith("~/")) {
    const rest = specifier.slice(2);
    const prefix = from.includes("/") && from.split("/")[0] !== "src" ? `${from.split("/")[0]}/` : "";
    bases = [rest, `src/${rest}`, `${prefix}${rest}`, `${prefix}src/${rest}`];
  } else if (specifier.startsWith(".")) {
    const dir = from.split("/").slice(0, -1);
    for (const seg of specifier.split("/")) {
      if (seg === "..") dir.pop();
      else if (seg !== ".") dir.push(seg);
    }
    bases = [dir.join("/")];
  } else {
    return [];
  }
  for (const base of bases) {
    for (const suffix of RESOLVE_SUFFIXES) {
      if (paths.has(base + suffix)) return [base + suffix];
    }
  }
  return [];
}

// ------------------------------------------------------------------ project-level

interface PackageJson {
  name?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface PackageDir {
  dir: string;
  framework: Framework;
}

/** Every package.json in the bundle, so each file can use its own workspace's framework (monorepos). */
function readPackageDirs(files: SourceFileInput[]): PackageDir[] {
  const dirs: PackageDir[] = [];
  for (const f of files) {
    if (f.path !== "package.json" && !f.path.endsWith("/package.json")) continue;
    try {
      const json = JSON.parse(f.content) as PackageJson;
      const deps = { ...stringRecord(json.devDependencies), ...stringRecord(json.dependencies) };
      const { framework } = detectFramework(deps);
      dirs.push({ dir: f.path.slice(0, -"package.json".length).replace(/\/$/, ""), framework });
    } catch {
      // ignore malformed package.json
    }
  }
  return dirs.sort((a, b) => b.dir.length - a.dir.length);
}

/** Framework of the nearest package.json that declares one; falls back to the project-wide framework. */
function frameworkForFile(path: string, packages: PackageDir[], fallback: Framework): Framework {
  for (const p of packages) {
    if ((p.dir === "" || path.startsWith(`${p.dir}/`)) && p.framework !== "unknown") return p.framework;
  }
  return fallback;
}

function readRootPackageJson(files: SourceFileInput[]): PackageJson {
  const candidates = files
    .filter((f) => f.path === "package.json" || f.path.endsWith("/package.json"))
    .sort((a, b) => a.path.split("/").length - b.path.split("/").length);
  const merged: PackageJson = { dependencies: {}, devDependencies: {} };
  for (const file of candidates) {
    try {
      const json = JSON.parse(file.content) as PackageJson;
      merged.name ??= json.name;
      Object.assign(merged.dependencies!, stringRecord(json.dependencies));
      Object.assign(merged.devDependencies!, stringRecord(json.devDependencies));
    } catch {
      // Ignore malformed package.json files; they simply contribute nothing.
    }
  }
  return merged;
}

function stringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === "string")) as Record<string, string>;
}

function detectFramework(deps: Record<string, string>): { framework: Framework; evidence?: string } {
  if (deps.next) return { framework: "nextjs", evidence: `package.json depends on next@${deps.next}` };
  if (deps.react) return { framework: "react", evidence: `package.json depends on react@${deps.react}` };
  return { framework: "unknown" };
}

function detectNextRouter(files: SourceFileInput[], framework: Framework): ScanResult["nextRouter"] {
  if (framework !== "nextjs") return undefined;
  const app = files.some((f) => /(^|\/)app\/(.*\/)?page\.[jt]sx?$/.test(f.path));
  const pages = files.some((f) => /(^|\/)pages\/.+\.[jt]sx?$/.test(f.path) && !/(^|\/)pages\/api\//.test(f.path));
  return app && pages ? "both" : app ? "app" : pages ? "pages" : undefined;
}

function detectImagesUnoptimized(file: SourceFileInput): boolean | undefined {
  const sf = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, scriptKind(file.path));
  let found: boolean | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && propName(node.name) === "images" && ts.isObjectLiteralExpression(node.initializer)) {
      for (const prop of node.initializer.properties) {
        if (ts.isPropertyAssignment(prop) && propName(prop.name) === "unoptimized") {
          found = prop.initializer.kind === ts.SyntaxKind.TrueKeyword;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

// ------------------------------------------------------------------ per-file

interface FileContext {
  path: string;
  sf: ts.SourceFile;
  lines: string[];
  /** Local identifiers bound to next/image and next/script default imports. */
  nextImageNames: Set<string>;
  nextScriptNames: Set<string>;
  /** Local identifier → imported asset path (e.g. `hero` → `../public/hero.jpg`). */
  assetImports: Map<string, string>;
  framework: Framework;
  /** Setter names from `const [x, setX] = useState()` in this file. */
  stateSetters: Set<string>;
  runtime: SourceImport["runtime"];
  /** Relative/alias specifiers this file loads with import(). */
  dynamicLocalImports: string[];
  /** Relative/alias specifiers this file imports statically. */
  staticLocalImports: string[];
  result: ScanResult;
}

interface FileScan {
  sf: ts.SourceFile;
  lines: string[];
  runtime: SourceImport["runtime"];
  dynamicImports: string[];
  staticImports: string[];
}

function scanFile(file: SourceFileInput, result: ScanResult, framework: Framework): FileScan {
  const sf = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, scriptKind(file.path));
  const ctx: FileContext = {
    path: file.path,
    sf,
    lines: file.content.split(/\r?\n/),
    nextImageNames: new Set(),
    nextScriptNames: new Set(),
    assetImports: new Map(),
    framework,
    stateSetters: new Set(),
    runtime: fileRuntime(file, sf, framework),
    dynamicLocalImports: [],
    staticLocalImports: [],
    result,
  };

  checkUseClientRoute(ctx);

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) handleImport(ctx, node);
    else if (ts.isCallExpression(node)) handleCall(ctx, node);
    else if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) handleJsxElement(ctx, node);
    else if (ts.isJsxAttribute(node)) handleJsxAttribute(ctx, node);
    ts.forEachChild(node, visit);
  };
  // Setters are collected in a first pass so effects can reference setters declared later.
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node)) collectStateSetter(ctx, node);
    ts.forEachChild(node, collect);
  };
  collect(sf);
  visit(sf);
  return { sf, lines: ctx.lines, runtime: ctx.runtime, dynamicImports: ctx.dynamicLocalImports, staticImports: ctx.staticLocalImports };
}

const SERVER_PATH = /(?:^|\/)(?:pages\/api\/|server-only\/|app\/(?:.*\/)?route\.[cm]?[jt]sx?$|middleware\.[cm]?[jt]s$|instrumentation\.[cm]?[jt]s$|scripts\/|tools\/|bin\/|server\/|prisma\/|[^/]+\.config\.[cm]?[jt]s$|[^/]+\.server\.[cm]?[jt]sx?$)/;

function fileRuntime(file: SourceFileInput, sf: ts.SourceFile, framework: Framework): SourceImport["runtime"] {
  if (SERVER_PATH.test(file.path)) return "server";
  const directive = firstDirective(sf);
  if (directive === "use server") return "server";
  if (/^\s*import\s+["']server-only["']/m.test(file.content)) return "server";
  if (directive === "use client") return "client";
  if (framework !== "nextjs") return "client";
  if (/(?:^|\/)pages\//.test(file.path)) return "client"; // pages router: rendered on server and hydrated on client
  return "unknown";
}

function firstDirective(sf: ts.SourceFile): string | undefined {
  const first = sf.statements[0];
  return first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) ? first.expression.text : undefined;
}

function handleImport(ctx: FileContext, node: ts.ImportDeclaration): void {
  if (!ts.isStringLiteral(node.moduleSpecifier)) return;
  const specifier = node.moduleSpecifier.text;
  const clause = node.importClause;

  if (specifier === "next/image" || specifier === "next/legacy/image") {
    if (clause?.name) ctx.nextImageNames.add(clause.name.text);
  }
  if (specifier === "next/script" && clause?.name) ctx.nextScriptNames.add(clause.name.text);
  if (/\.(?:png|jpe?g|webp|avif|gif|svg)$/i.test(specifier) && clause?.name) {
    ctx.assetImports.set(clause.name.text, specifier);
  }

  if (clause?.isTypeOnly) return;
  if (!packageNameOf(specifier) && !/\.(?:png|jpe?g|webp|avif|gif|svg|css|scss|sass|less|json)$/i.test(specifier)) {
    ctx.staticLocalImports.push(specifier);
  }
  const heavy = lookupHeavy(specifier);
  if (!heavy) return;
  let style: SourceImport["style"] = "side-effect";
  if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) style = "namespace";
  else if (clause?.name) style = "default";
  else if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
    // `import { type X }` only: no runtime import
    if (clause.namedBindings.elements.every((e) => e.isTypeOnly)) return;
    style = "named";
  }
  ctx.result.heavyImports.push({ ...loc(ctx, node), packageName: packageNameOf(specifier)!, specifier, kind: "static", style, runtime: ctx.runtime, importerLoadedLazily: false });
}

function handleCall(ctx: FileContext, node: ts.CallExpression): void {
  // Dynamic import() and require()
  const arg = node.arguments[0];
  if (arg && ts.isStringLiteralLike(arg)) {
    const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
    const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
    if (isDynamicImport && !packageNameOf(arg.text)) ctx.dynamicLocalImports.push(arg.text);
    if (isDynamicImport || isRequire) {
      const heavy = lookupHeavy(arg.text);
      if (heavy) {
        ctx.result.heavyImports.push({
          ...loc(ctx, node),
          packageName: packageNameOf(arg.text)!,
          specifier: arg.text,
          kind: isDynamicImport ? "dynamic" : "require",
          style: isDynamicImport ? "dynamic" : "default",
          runtime: ctx.runtime,
          importerLoadedLazily: false,
        });
      }
    }
  }

  const callee = calleeName(node.expression);
  if (callee === "useEffect" || callee === "useLayoutEffect") checkEffect(ctx, node, callee);
  collectApiCall(ctx, node);
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
/** `fetch`, `$fetch` (ofetch/Nuxt), `ky`, `axios` called directly with a URL. */
const DIRECT_CLIENTS = new Set(["fetch", "$fetch", "ky", "axios"]);
/** Hooks whose first argument is the request URL (SWR's key). */
const URL_KEY_HOOKS = new Set(["useSWR", "useSWRImmutable"]);
/** Objects whose `.get/.post(...)` are HTTP calls: axios, ky, and typical client instances (`api`, `http`, `request`, `service`). */
const CLIENT_OBJECT = /^(?:axios|ky|\w*(?:api|Api|API|http|Http|client|Client|request|Request|service|Service|instance|Instance|fetcher|Fetcher))$/;

/**
 * Records browser-side HTTP calls whose URL is known statically, so HAR requests can be traced to the
 * line that makes them. URLs built at runtime (variables only) are skipped rather than guessed.
 */
function collectApiCall(ctx: FileContext, node: ts.CallExpression): void {
  if (ctx.runtime === "server") return;
  const full = calleeName(node.expression, true);
  let method: string | undefined;
  let urlArg: ts.Expression | undefined = node.arguments[0];
  let options: ts.Expression | undefined = node.arguments[1];

  if (full && (DIRECT_CLIENTS.has(full) || URL_KEY_HOOKS.has(full))) method = "GET";
  else if (full?.includes(".")) {
    const [obj, name] = full.split(".");
    if (obj && name && CLIENT_OBJECT.test(obj) && HTTP_METHODS.has(name)) method = name.toUpperCase();
  }
  // axios-style config: request({ url: "products/home", method: "get" }), axios({ url })
  const config = node.arguments[0];
  if (!method && config && ts.isObjectLiteralExpression(config) && node.arguments.length === 1) {
    const url = objectProp(config, "url");
    if (url) {
      method = "GET";
      urlArg = url;
      options = config;
    }
  }
  if (!method) return;

  const url = staticUrl(urlArg);
  if (!url) return;
  method = methodOption(options) ?? method;

  const effect = enclosingEffect(node);
  ctx.result.apiCalls.push({
    ...loc(ctx, node),
    method,
    urlPattern: url.pattern,
    dynamic: url.pattern.includes("*"),
    relative: url.relative,
    inEffect: effect !== undefined,
    effectDeps: effect,
    runtime: ctx.runtime,
    function: enclosingFunctionName(node),
    usedBy: [],
    viaQueryCache: false,
  });
}

function objectProp(obj: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && propName(prop.name) === name) return prop.initializer;
  }
  return undefined;
}

type UrlPart = { text: string } | { dynamic: true };

/** Flattens `"a" + x + "b"` and `` `a${x}b` `` into literal and dynamic parts. */
function urlParts(expr: ts.Expression): UrlPart[] | undefined {
  if (ts.isParenthesizedExpression(expr)) return urlParts(expr.expression);
  if (ts.isStringLiteralLike(expr)) return [{ text: expr.text }];
  if (ts.isTemplateExpression(expr)) {
    const parts: UrlPart[] = [{ text: expr.head.text }];
    for (const span of expr.templateSpans) parts.push({ dynamic: true }, { text: span.literal.text });
    return parts;
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = urlParts(expr.left) ?? [{ dynamic: true as const }];
    const right = urlParts(expr.right) ?? [{ dynamic: true as const }];
    return [...left, ...right];
  }
  return undefined;
}

/**
 * Turns a URL expression into a path pattern:
 *   "/api/products?x=1"            → /api/products            (absolute)
 *   `/api/items/${id}`             → /api/items/*             (absolute)
 *   "products/home"                → products/home            (relative: axios baseURL)
 *   `${BASE_URL}/api/v1/carts`     → api/v1/carts             (relative: unknown base)
 *   "https://x.com/api/a"          → /api/a                   (absolute)
 * Returns undefined when too little of the URL is static to match reliably.
 */
function staticUrl(arg: ts.Expression | undefined): { pattern: string; relative: boolean } | undefined {
  if (!arg) return undefined;
  const parts = urlParts(arg);
  if (!parts) return undefined;

  let relative = false;
  // A leading dynamic part is a base URL (`${BASE_URL}/x`, `API + "/x"`).
  if (parts[0] && "dynamic" in parts[0]) {
    relative = true;
    parts.shift();
  } else if (parts[0] && "text" in parts[0] && parts[0].text === "" && parts[1] && "dynamic" in parts[1]) {
    relative = true;
    parts.splice(0, 2);
  }

  let text = "";
  for (const p of parts) {
    if ("dynamic" in p) {
      text += "*";
      continue;
    }
    const cut = p.text.search(/[?#]/);
    if (cut >= 0) {
      text += p.text.slice(0, cut);
      break;
    }
    text += p.text;
  }

  const absolute = /^https?:\/\/[^/]+(\/.*)?$/i.exec(text);
  if (absolute) {
    text = absolute[1] ?? "/";
    relative = false;
  } else if (/^[a-z]+:/i.test(text) || text.startsWith("//")) {
    return undefined; // mailto:, data:, protocol-relative to another host
  }
  if (!relative && !text.startsWith("/")) relative = true; // "products/home" with an axios baseURL
  text = text.replace(/\*+/g, "*").replace(/\/{2,}/g, "/");
  if (relative) text = text.replace(/^\/+/, "");
  if (text.length > 1) text = text.replace(/\/+$/, "");
  // Enough static text to identify an endpoint: not just "/", "*" or a single short word.
  const literal = text.replace(/[*/]/g, "");
  if (literal.length < 3 || !/^[\w\-./*:@~]+$/.test(text)) return undefined;
  return { pattern: relative ? text : text.startsWith("/") ? text : `/${text}`, relative };
}

/** `fetch(url, { method: "POST" })` → POST. */
function methodOption(arg: ts.Expression | undefined): string | undefined {
  if (!arg || !ts.isObjectLiteralExpression(arg)) return undefined;
  const method = objectProp(arg, "method");
  return method && ts.isStringLiteralLike(method) ? method.text.toUpperCase() : undefined;
}

/** Nearest enclosing named function: `function getX()`, `const getX = () =>`, `export const fetchX = () =>`. */
function enclosingFunctionName(node: ts.Node): string | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isFunctionDeclaration(current) && current.name) return current.name.text;
    if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current)) && ts.isVariableDeclaration(current.parent) && ts.isIdentifier(current.parent.name)) {
      return current.parent.name.text;
    }
    if (ts.isMethodDeclaration(current) && ts.isIdentifier(current.name)) return current.name.text;
    current = current.parent;
  }
  return undefined;
}

/** Dependency kind of the useEffect/useLayoutEffect whose callback contains `node`, if any. */
function enclosingEffect(node: ts.Node): "none" | "empty" | "some" | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    const parent: ts.Node | undefined = current.parent;
    if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current)) && parent && ts.isCallExpression(parent) && parent.arguments[0] === current) {
      const name = calleeName(parent.expression);
      if (name === "useEffect" || name === "useLayoutEffect") {
        const deps = parent.arguments[1];
        if (!deps) return "none";
        return ts.isArrayLiteralExpression(deps) && deps.elements.length === 0 ? "empty" : "some";
      }
      // A callback handed to anything else (event handler, promise) is not "the effect" itself.
      if (DEFERRED_CALLBACK.test(name ?? "")) return undefined;
    }
    current = parent;
  }
  return undefined;
}

function collectStateSetter(ctx: FileContext, node: ts.VariableDeclaration): void {
  if (!ts.isArrayBindingPattern(node.name) || !node.initializer || !ts.isCallExpression(node.initializer)) return;
  const callee = calleeName(node.initializer.expression);
  if (callee !== "useState" && callee !== "useReducer") return;
  const second = node.name.elements[1];
  if (second && ts.isBindingElement(second) && ts.isIdentifier(second.name)) ctx.stateSetters.add(second.name.text);
}

function checkEffect(ctx: FileContext, node: ts.CallExpression, hook: string): void {
  const [callback, deps] = node.arguments;
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return;

  const calls = collectCalls(callback.body);
  const setters = calls.filter((c) => ctx.stateSetters.has(c));
  const fetches = calls.some((c) => c === "fetch" || c.startsWith("axios"));

  if (!deps && setters.length > 0) {
    ctx.result.patterns.push({
      ...loc(ctx, node),
      ruleId: "effect-no-deps-sets-state",
      message: `${hook} has no dependency array and calls ${[...new Set(setters)].join(", ")}. It runs after every render, and each state update schedules another render (an infinite loop if the update is unconditional).`,
    });
  }
  if (fetches && ctx.framework === "nextjs" && ctx.runtime !== "server") {
    ctx.result.patterns.push({
      ...loc(ctx, node),
      ruleId: "client-fetch-in-effect",
      message: `Data is fetched in ${hook} on the client, so it starts only after the JavaScript loads and the component renders.`,
    });
  }
}

/** Callbacks registered here run later (on events/timers), not as part of the effect itself. */
const DEFERRED_CALLBACK = /^(?:addEventListener|removeEventListener|subscribe|on|on[A-Z]\w*|setInterval|setTimeout|requestAnimationFrame|requestIdleCallback|observe|listen|watch)$/;

/**
 * Names of functions called while an effect runs, e.g. `setItems`, `fetch`, `axios.get`.
 * Handlers that are only defined or registered for later (event listeners, timers, named
 * handler variables) are skipped, so `addEventListener("resize", () => setX())` is not counted.
 */
function collectCalls(root: ts.Node): string[] {
  // Local helpers defined inside the effect (`const load = async () => {...}; load();`) run as part
  // of the effect when they are called, so their bodies are followed once.
  const localFns = new Map<string, ts.Node>();
  const findLocal = (n: ts.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) localFns.set(n.name.text, n.body);
    else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      localFns.set(n.name.text, n.initializer.body);
    }
    ts.forEachChild(n, findLocal);
  };
  findLocal(root);

  const names: string[] = [];
  const followed = new Set<string>();
  const visit = (n: ts.Node, scopeRoot: ts.Node): void => {
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) && n !== scopeRoot) {
      const parent = n.parent;
      if (ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) return;
      if (ts.isCallExpression(parent) && DEFERRED_CALLBACK.test(calleeName(parent.expression) ?? "")) return;
    }
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression, true);
      if (name) {
        names.push(name);
        const local = localFns.get(name);
        if (local && !followed.has(name)) {
          followed.add(name);
          visit(local, local);
        }
      }
    }
    ts.forEachChild(n, (child) => visit(child, scopeRoot));
  };
  visit(root, root);
  return names;
}

function handleJsxElement(ctx: FileContext, node: ts.JsxSelfClosingElement | ts.JsxOpeningElement): void {
  const tag = node.tagName.getText(ctx.sf);
  const attrs = readAttributes(node);

  if (tag === "img" || ctx.nextImageNames.has(tag)) {
    const srcAttr = attrs.get("src");
    let src = srcAttr?.literal;
    if (!src && srcAttr?.identifier) src = ctx.assetImports.get(srcAttr.identifier) ?? undefined;
    const image: SourceImage = {
      ...loc(ctx, node),
      tag: tag === "img" ? "img" : "Image",
      src,
      className: attrs.get("className")?.literal ?? attrs.get("class")?.literal,
      alt: attrs.get("alt")?.literal,
      loading: attrs.get("loading")?.literal,
      priority: attrs.has("priority") && attrs.get("priority")?.literal !== "false",
      fetchPriority: attrs.get("fetchPriority")?.literal ?? attrs.get("fetchpriority")?.literal,
      inNextApp: ctx.framework === "nextjs",
      runtime: ctx.runtime,
    };
    ctx.result.images.push(image);
  }

  if (tag === "script" || ctx.nextScriptNames.has(tag)) {
    const script: SourceScript = {
      ...loc(ctx, node),
      tag: tag === "script" ? "script" : "Script",
      src: attrs.get("src")?.literal,
      async: attrs.has("async") && attrs.get("async")?.literal !== "false",
      defer: attrs.has("defer") && attrs.get("defer")?.literal !== "false",
      strategy: attrs.get("strategy")?.literal,
    };
    ctx.result.scripts.push(script);
  }

  // <SomeContext.Provider value={{...}}>: a new object every render re-renders every consumer.
  if (tag.endsWith(".Provider")) {
    const value = attrs.get("value");
    if (value?.isFreshObject) {
      ctx.result.patterns.push({
        ...loc(ctx, node),
        ruleId: "context-value-inline",
        message: `${tag} receives a new ${value.isFreshObject} on every render, so every consumer re-renders whenever this component renders.`,
      });
    }
  }
}

function handleJsxAttribute(ctx: FileContext, node: ts.JsxAttribute): void {
  // key={index} where index is the second parameter of the enclosing .map((item, index) => ...)
  if (node.name.getText(ctx.sf) !== "key" || !node.initializer || !ts.isJsxExpression(node.initializer)) return;
  const expr = node.initializer.expression;
  if (!expr || !ts.isIdentifier(expr)) return;
  let parent: ts.Node | undefined = node.parent;
  while (parent && !ts.isArrowFunction(parent) && !ts.isFunctionExpression(parent)) parent = parent.parent;
  if (!parent || !(ts.isArrowFunction(parent) || ts.isFunctionExpression(parent))) return;
  const indexParam = parent.parameters[1];
  const call = parent.parent;
  const isMap =
    call && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "map";
  if (isMap && indexParam && ts.isIdentifier(indexParam.name) && indexParam.name.text === expr.text && !isStaticArraySource((call as ts.CallExpression).expression as ts.PropertyAccessExpression)) {
    ctx.result.patterns.push({
      ...loc(ctx, node),
      ruleId: "index-as-key",
      message: `List items use the array index "${expr.text}" as key. When items are inserted, removed or reordered, React re-renders and re-mounts the wrong items.`,
    });
  }
}

/**
 * Lists built from Array(n), Array.from(...), [...Array(n)] or an array literal are static
 * (skeletons, placeholders): index keys are harmless there, so they are not reported.
 */
function isStaticArraySource(access: ts.PropertyAccessExpression): boolean {
  let target: ts.Expression = access.expression;
  while (ts.isParenthesizedExpression(target)) target = target.expression;
  if (ts.isArrayLiteralExpression(target)) return true;
  if (ts.isCallExpression(target) || ts.isNewExpression(target)) {
    const callee = target.expression;
    if (ts.isIdentifier(callee) && callee.text === "Array") return true;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "Array") return true;
    // Array(5).fill(0).map(...), Array.from({length}).map(...)
    if (ts.isPropertyAccessExpression(callee)) return isStaticArraySource(callee);
  }
  return false;
}

function checkUseClientRoute(ctx: FileContext): void {
  if (ctx.framework !== "nextjs") return;
  if (!/(^|\/)app\/(.*\/)?(page|layout)\.[jt]sx?$/.test(ctx.path)) return;
  const first = ctx.sf.statements[0];
  if (first && firstDirective(ctx.sf) === "use client") {
    const kind = /layout\.[jt]sx?$/.test(ctx.path) ? "layout" : "page";
    ctx.result.patterns.push({
      ...loc(ctx, first),
      ruleId: "use-client-route",
      message: `This route ${kind} is marked "use client", so the entire ${kind} and everything it imports is shipped as client JavaScript and hydrated.`,
    });
  }
}

// ------------------------------------------------------------------ helpers

interface AttrInfo {
  literal?: string;
  identifier?: string;
  /** "object literal" / "array literal" / "inline function" when the value is created fresh each render. */
  isFreshObject?: string;
}

function readAttributes(node: ts.JsxSelfClosingElement | ts.JsxOpeningElement): Map<string, AttrInfo> {
  const map = new Map<string, AttrInfo>();
  for (const prop of node.attributes.properties) {
    if (!ts.isJsxAttribute(prop)) continue;
    const name = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText();
    const init = prop.initializer;
    if (!init) {
      map.set(name, {});
      continue;
    }
    if (ts.isStringLiteral(init)) {
      map.set(name, { literal: init.text });
      continue;
    }
    if (ts.isJsxExpression(init) && init.expression) {
      const e = init.expression;
      if (ts.isStringLiteralLike(e)) map.set(name, { literal: e.text });
      else if (e.kind === ts.SyntaxKind.TrueKeyword) map.set(name, { literal: "true" });
      else if (e.kind === ts.SyntaxKind.FalseKeyword) map.set(name, { literal: "false" });
      else if (ts.isIdentifier(e)) map.set(name, { identifier: e.text });
      else if (ts.isObjectLiteralExpression(e)) map.set(name, { isFreshObject: "object literal" });
      else if (ts.isArrayLiteralExpression(e)) map.set(name, { isFreshObject: "array literal" });
      else if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) map.set(name, { isFreshObject: "inline function" });
      else map.set(name, {});
    }
  }
  return map;
}

function calleeName(expr: ts.Expression, includeObject = false): string | undefined {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) {
    if (includeObject && ts.isIdentifier(expr.expression)) return `${expr.expression.text}.${expr.name.text}`;
    // React.useEffect → useEffect
    return expr.name.text;
  }
  return undefined;
}

function propName(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".ts") || path.endsWith(".mts") || path.endsWith(".cts")) return ts.ScriptKind.TS;
  // .js files in React projects commonly contain JSX.
  return ts.ScriptKind.JSX;
}

function loc(ctx: FileContext, node: ts.Node): { file: string; line: number; component?: string; snippet?: string } {
  const { line } = ctx.sf.getLineAndCharacterOfPosition(node.getStart(ctx.sf));
  const text = (ctx.lines[line] ?? "").trim();
  return {
    file: ctx.path,
    line: line + 1,
    component: enclosingComponent(node),
    snippet: text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 1)}…` : text || undefined,
  };
}

/** Nearest enclosing function whose name looks like a component (PascalCase) or a hook (useX). */
function enclosingComponent(node: ts.Node): string | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    let name: string | undefined;
    if (ts.isFunctionDeclaration(current) && current.name) name = current.name.text;
    else if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current)) && ts.isVariableDeclaration(current.parent) && ts.isIdentifier(current.parent.name)) {
      name = current.parent.name.text;
    }
    if (name && (/^[A-Z]/.test(name) || /^use[A-Z]/.test(name))) return name;
    current = current.parent;
  }
  return undefined;
}

export type { SourcePattern };
