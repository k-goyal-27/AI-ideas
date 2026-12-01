import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bundleFromDirectory, scanSource } from "../src/index.js";

const FIXTURE = fileURLToPath(new URL("../../../fixtures/source/sample-next-shop", import.meta.url));
const scan = (files: Record<string, string>) => scanSource(Object.entries(files).map(([path, content]) => ({ path, content })));
const rules = (r: ReturnType<typeof scanSource>) => r.patterns.map((p) => p.ruleId);

describe("bundleFromDirectory", () => {
  const bundle = bundleFromDirectory(FIXTURE);
  const paths = bundle.files.map((f) => f.path);

  it("never includes dependencies, env files, tests or assets", () => {
    expect(paths.some((p) => p.includes("node_modules"))).toBe(false);
    expect(paths).not.toContain(".env");
    expect(paths.some((p) => p.endsWith(".test.tsx"))).toBe(false);
    expect(paths.some((p) => p.startsWith("public/"))).toBe(false);
    expect(JSON.stringify(bundle)).not.toContain("do-not-upload");
  });

  it("includes source, package.json and next.config", () => {
    expect(paths).toEqual(expect.arrayContaining(["package.json", "next.config.js", "app/page.tsx", "components/Hero.tsx"]));
  });
});

describe("scanSource on the fixture project", () => {
  const result = scanSource(bundleFromDirectory(FIXTURE).files);

  it("detects the framework, router and config", () => {
    expect(result).toMatchObject({ framework: "nextjs", nextRouter: "app", projectName: "sample-next-shop", config: { imagesUnoptimized: true } });
    expect(result.parseErrors).toEqual([]);
  });

  it("finds every planted pattern at the right line", () => {
    expect(result.patterns.map((p) => `${p.ruleId}@${p.file}:${p.line}`).sort()).toEqual([
      "client-fetch-in-effect@app/page.tsx:16",
      "client-fetch-in-effect@components/Recommendations.tsx:9",
      "context-value-inline@components/CartContext.tsx:9",
      "effect-no-deps-sets-state@components/ProductGrid.tsx:12",
      "index-as-key@components/ProductGrid.tsx:23",
      "use-client-route@app/page.tsx:1",
    ]);
  });

  it("does not flag an effect whose setState only runs in an event listener", () => {
    expect(result.patterns.filter((p) => p.ruleId === "effect-no-deps-sets-state")).toHaveLength(1);
  });

  it("classifies heavy imports by runtime and code-splitting", () => {
    const byFile = Object.fromEntries(result.heavyImports.map((i) => [`${i.packageName}@${i.file}`, i]));
    expect(byFile["exceljs@app/api/export/route.ts"]).toMatchObject({ runtime: "server" });
    expect(byFile["recharts@components/LazyChart.tsx"]).toMatchObject({ importerLoadedLazily: true });
    expect(byFile["recharts@components/SalesChart.tsx"]).toMatchObject({ importerLoadedLazily: false, runtime: "client" });
    // reached through a static import from a "use client" page
    expect(byFile["lodash@components/ProductGrid.tsx"]).toMatchObject({ runtime: "client", style: "default" });
    // `import type` is not a runtime import
    expect(result.heavyImports.filter((i) => i.packageName === "moment")).toHaveLength(1);
  });

  it("records images with resolved asset paths and attributes", () => {
    const hero = result.images.find((i) => i.file === "components/Hero.tsx")!;
    expect(hero).toMatchObject({ tag: "Image", src: "../public/hero.jpg", loading: "lazy", priority: false, alt: "Autumn collection banner", inNextApp: true });
  });

  it("records synchronous scripts", () => {
    expect(result.scripts[0]).toMatchObject({ tag: "script", async: false, defer: false, src: "https://cdn.thirdparty-chat.example/widget.js" });
  });
});

describe("scanSource precision", () => {
  it("uses each workspace's own framework in a monorepo", () => {
    const r = scan({
      "package.json": JSON.stringify({ name: "mono" }),
      "apps/web/package.json": JSON.stringify({ dependencies: { next: "15.0.0", react: "19" } }),
      "apps/admin/package.json": JSON.stringify({ dependencies: { react: "19", vite: "6" } }),
      "apps/web/app/page.tsx": `"use client";\nexport default function P(){ return <img src="/a.jpg" alt="a" /> }`,
      "apps/admin/src/App.tsx": `export function App(){ return <img src="/b.jpg" alt="b" /> }`,
    });
    expect(r.framework).toBe("nextjs");
    expect(r.images.map((i) => [i.file, i.inNextApp]).sort()).toEqual([
      ["apps/admin/src/App.tsx", false],
      ["apps/web/app/page.tsx", true],
    ]);
  });

  it("ignores index keys on static skeleton lists", () => {
    const r = scan({
      "a.tsx": `export const A = () => <>{Array.from({ length: 3 }).map((_, i) => <div key={i} />)}{[...Array(4)].map((_, i) => <p key={i} />)}{[1,2].map((n, i) => <b key={i} />)}</>;`,
      "b.tsx": `export const B = ({ items }) => <ul>{items.map((it, i) => <li key={i}>{it}</li>)}</ul>;`,
    });
    expect(r.patterns.map((p) => p.file)).toEqual(["b.tsx"]);
  });

  it("follows local async helpers called inside effects", () => {
    const r = scan({
      "package.json": JSON.stringify({ dependencies: { next: "14" } }),
      "c.tsx": `"use client";\nimport { useEffect, useState } from "react";\nexport function C(){ const [d, setD] = useState(); useEffect(() => { const load = async () => { const r = await fetch("/x"); setD(await r.json()); }; load(); }); return null; }`,
    });
    expect(rules(r).sort()).toEqual(["client-fetch-in-effect", "effect-no-deps-sets-state"]);
  });

  it("treats route handlers, server-only folders and 'use server' files as server code", () => {
    const r = scan({
      "package.json": JSON.stringify({ dependencies: { next: "14" } }),
      "app/api/x/route.ts": `import XLSX from "xlsx";`,
      "lib/server-only/pdf.ts": `import * as pdf from "pdfjs-dist";`,
      "lib/actions.ts": `"use server";\nimport ExcelJS from "exceljs";`,
    });
    expect(r.heavyImports.map((i) => i.runtime)).toEqual(["server", "server", "server"]);
  });

  it("reports parse problems without failing the scan", () => {
    const r = scan({ "ok.ts": "export const a = 1;", "weird.tsx": "export const = <div" });
    expect(r.filesAnalyzed).toBe(2); // the TS parser is error-tolerant
  });
});

describe("API call sites", () => {
  const next = { "package.json": JSON.stringify({ dependencies: { next: "15.0.0", react: "19.0.0" } }) };

  it("records fetch inside a local helper of useEffect([]) with its component", () => {
    const r = scan({
      ...next,
      "app/page.tsx": `"use client";\nimport { useEffect } from "react";\nexport default function Home() {\n  useEffect(() => {\n    const load = async () => {\n      await fetch("/api/products?x=1");\n    };\n    load();\n  }, []);\n  return null;\n}`,
    });
    expect(r.apiCalls).toEqual([
      expect.objectContaining({ file: "app/page.tsx", line: 6, component: "Home", method: "GET", urlPattern: "/api/products", dynamic: false, inEffect: true, effectDeps: "empty", runtime: "client" }),
    ]);
  });

  it("reads axios methods, fetch method options and template prefixes", () => {
    const r = scan({
      ...next,
      "components/A.tsx": `"use client";\nimport axios from "axios";\nexport function A({ id }) {\n  const save = () => axios.post(\`/api/items/\${id}\`);\n  useEffect(() => { fetch("https://shop.example.com/api/cart/", { method: "put" }); });\n  return null;\n}`,
    });
    expect(r.apiCalls.map((c) => [c.method, c.urlPattern, c.dynamic, c.inEffect, c.effectDeps])).toEqual([
      ["POST", "/api/items/*", true, false, undefined],
      ["PUT", "/api/cart", false, true, "none"],
    ]);
  });

  it("skips route handlers and URLs that are not static", () => {
    const r = scan({
      ...next,
      "app/api/x/route.ts": `export async function GET() { return fetch("/api/upstream"); }`,
      "components/B.tsx": `"use client";\nexport function B({ url }) { fetch(url); fetch(base + "/x"); return null; }`,
    });
    expect(r.apiCalls).toEqual([]);
  });
});

describe("API calls through wrappers and hooks", () => {
  const files = {
    "package.json": JSON.stringify({ dependencies: { next: "15.0.0", react: "19.0.0" } }),
    "src/service/request.ts": `import Axios from "axios";\nconst service = Axios.create({ baseURL: BASE_URL });\nexport default service;`,
    "src/service/reviews.ts": `import request from "./request";\nexport function getReviews(params) {\n  return request({ url: \`google/reviews\`, method: "get", params });\n}\nexport const getItem = (id) => request({ url: "items/" + id });\nexport const getAll = () => axios.get(\`\${BASE_URL}/api/v1/all?x=1\`);`,
    "src/hooks/useReviews.ts": `import { useQuery } from "@tanstack/react-query";\nimport { getReviews } from "../service/reviews";\nexport const fetchReviews = () => getReviews({}).then((r) => r.data);\nexport function useReviews() {\n  return useQuery({ queryKey: ["r"], queryFn: fetchReviews });\n}`,
    "src/components/Footer.tsx": `"use client";\nimport { useReviews } from "../hooks/useReviews";\nexport function Footer() {\n  const { data } = useReviews();\n  return null;\n}`,
    "src/app/sitemap.xml/route.ts": `import { getReviews } from "../../service/reviews";\nexport async function GET() { return getReviews(); }`,
  };
  const r = scan(files);
  const byUrl = Object.fromEntries(r.apiCalls.map((c) => [c.urlPattern, c]));

  it("reads axios config calls and base-URL templates as relative patterns", () => {
    expect(Object.keys(byUrl).sort()).toEqual(["api/v1/all", "google/reviews", "items/*"]);
    expect(byUrl["google/reviews"]).toMatchObject({ method: "GET", relative: true, function: "getReviews", file: "src/service/reviews.ts", line: 3 });
  });

  it("follows wrappers and hooks to the components, skipping server routes", () => {
    expect(byUrl["google/reviews"]!.usedBy.map((u) => `${u.file}:${u.line} ${u.component}`)).toEqual(["src/components/Footer.tsx:4 Footer"]);
    expect(byUrl["google/reviews"]!.viaQueryCache).toBe(true);
  });
});

