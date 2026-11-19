import type {
  Framework,
  SourceCodeAnalysis,
  SourceImage,
  SourceImport,
  SourcePattern,
  SourceScript,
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
  return result;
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
  return { runtime: ctx.runtime, dynamicImports: ctx.dynamicLocalImports, staticImports: ctx.staticLocalImports };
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
