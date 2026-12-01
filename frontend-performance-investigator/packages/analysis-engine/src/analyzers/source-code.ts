import {
  HEAVY_PACKAGES,
  type EvidenceRef,
  type LighthouseMetrics,
  type NetworkMetrics,
  type NormalizedPerformanceData,
  type PerformanceFinding,
  type Severity,
  type SourceCodeAnalysis,
  type SourceImage,
  type SourceLocation,
} from "@afi/shared-types";
import type { Analyzer } from "../core/analyzer.js";
import { MAX_LOCATIONS, SOURCE_RULES } from "../rules/source-rules.js";
import { thresholdsFor } from "../rules/thresholds.js";
import { formatMetric, rateMetric, severityForOpportunity } from "../scoring/severity.js";
import { formatBytes, formatMs } from "../utils/format.js";
import { callSitesFor, requestPath } from "../rules/api-match.js";

/**
 * Turns static source facts into findings, and links them to runtime evidence when a
 * Lighthouse report is also present. Without runtime evidence every finding is "potential".
 */
export class SourceCodeAnalyzer implements Analyzer {
  readonly id = "source-code";
  readonly description = "Static analysis of React/Next.js source, linked to Lighthouse measurements when available.";
  readonly requires = ["sourceCode"] as const;

  analyze(data: NormalizedPerformanceData): PerformanceFinding[] {
    return data.sourceCode.flatMap((src) => [
      ...lcpImageFindings(src, data.lighthouse),
      ...imageFindings(src, data.lighthouse),
      ...scriptFindings(src, data.lighthouse),
      ...heavyImportFindings(src, data.lighthouse),
      ...patternFindings(src, data.lighthouse, data.network),
    ]);
  }
}

// ------------------------------------------------------------------ helpers

function where(l: SourceLocation): string {
  return `${l.file}:${l.line}${l.component ? ` (${l.component})` : ""}`;
}

function locationEvidence(locs: SourceLocation[]): string[] {
  const lines = locs.slice(0, MAX_LOCATIONS).map((l) => `${where(l)}${l.snippet ? ` → ${l.snippet}` : ""}`);
  if (locs.length > MAX_LOCATIONS) lines.push(`…and ${locs.length - MAX_LOCATIONS} more location(s).`);
  return lines;
}

function locationRefs(fileId: string, locs: SourceLocation[]): EvidenceRef[] {
  return locs.slice(0, MAX_LOCATIONS).map((l) => ({ fileId, source: "source-code" as const, path: `${l.file}:${l.line}` }));
}

const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const maxSeverity = (a: Severity, b: Severity): Severity => (SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b);

/** `/_next/static/media/hero.4f2a.jpg` and `../public/hero.jpg` → `hero.jpg` (Next/webpack hash removed). */
export function assetKey(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let path = url;
  // next/image URLs: /_next/image?url=%2Fimages%2Fhero.jpg&w=...
  const nextImage = /[?&]url=([^&"'\s]+)/.exec(url);
  if (nextImage) {
    try {
      path = decodeURIComponent(nextImage[1]!);
    } catch {
      path = nextImage[1]!;
    }
  }
  const file = path.split(/[?#]/)[0]!.split("/").pop();
  if (!file || !/\.[a-z0-9]{2,5}$/i.test(file)) return undefined;
  const parts = file.toLowerCase().split(".");
  const ext = parts.pop()!;
  // drop hash-like segments: hero.4f2a9c.jpg, hero-4f2a9c1b.jpg
  const stem = parts.filter((p, i) => i === 0 || !/^[a-f0-9]{4,}$/.test(p)).join(".").replace(/-[a-f0-9]{8,}$/, "");
  return `${stem}.${ext}`;
}

function attrFromSnippet(snippet: string | undefined, attr: string): string | undefined {
  if (!snippet) return undefined;
  const m = new RegExp(`\\s${attr}="([^"]*)"`, "i").exec(snippet);
  return m?.[1];
}

function lcpRating(l: LighthouseMetrics): { severity: Severity | null; text: string } {
  const t = thresholdsFor(l.formFactor).find((x) => x.key === "lcpMs")!;
  if (l.lcpMs === undefined) return { severity: null, text: "LCP not measured" };
  const rating = rateMetric(l.lcpMs, t);
  const text = `LCP measured at ${formatMetric(l.lcpMs, t)} (good <= ${formatMetric(t.good, t)})`;
  return { severity: rating === "poor" ? "high" : rating === "needs-improvement" ? "medium" : null, text };
}

// ------------------------------------------------------------------ LCP image ↔ source

interface ImageMatch {
  image: SourceImage;
  how: string;
  confidence: number;
}

/** Finds the source element that renders Lighthouse's LCP element, by asset name, alt text, then a unique class. */
export function matchLcpImage(lcp: NonNullable<LighthouseMetrics["lcpElement"]>, images: SourceImage[]): ImageMatch | undefined {
  const srcKey = assetKey(attrFromSnippet(lcp.snippet, "src"));
  if (srcKey) {
    const hits = images.filter((i) => assetKey(i.src) === srcKey);
    if (hits.length === 1) return { image: hits[0]!, how: `image file "${srcKey}"`, confidence: 0.9 };
  }
  const alt = attrFromSnippet(lcp.snippet, "alt") ?? lcp.nodeLabel;
  if (alt) {
    const hits = images.filter((i) => i.alt && i.alt.trim().toLowerCase() === alt.trim().toLowerCase());
    if (hits.length === 1) return { image: hits[0]!, how: `alt text "${alt}"`, confidence: 0.85 };
  }
  const classes = [
    ...(attrFromSnippet(lcp.snippet, "class")?.split(/\s+/) ?? []),
    ...(lcp.selector?.split(/[\s>]+/).pop()?.split(".").slice(1) ?? []),
  ].filter((c) => c.length >= 4);
  for (const cls of new Set(classes)) {
    const hits = images.filter((i) => i.className?.split(/\s+/).includes(cls));
    if (hits.length === 1) return { image: hits[0]!, how: `CSS class "${cls}"`, confidence: 0.7 };
  }
  return undefined;
}

function lcpImageFindings(src: SourceCodeAnalysis, reports: LighthouseMetrics[]): PerformanceFinding[] {
  const findings: PerformanceFinding[] = [];
  for (const l of reports) {
    if (!l.lcpElement) continue;
    const match = matchLcpImage(l.lcpElement, src.images);
    if (!match) continue;
    const { image } = match;
    const lcp = lcpRating(l);
    if (!lcp.severity) continue; // LCP is good: nothing to fix

    const lazy = image.loading === "lazy";
    const prioritized = image.priority || image.fetchPriority === "high";
    if (!lazy && prioritized) continue;

    const isNextImage = image.tag === "Image";
    const severity: Severity = lazy ? lcp.severity : "medium";
    const evidence = [
      `${lcp.text} — Lighthouse ${l.lighthouseVersion}${l.formFactor ? `, ${l.formFactor}` : ""}.`,
      `Lighthouse LCP element: ${l.lcpElement.selector ?? l.lcpElement.nodeLabel ?? "image"}.`,
      `Matched to your code by ${match.how}: ${where(image)}`,
      ...(image.snippet ? [`→ ${image.snippet}`] : []),
    ];
    findings.push({
      id: `src-lcp-image-${l.fileId}`,
      title: lazy
        ? `Slow LCP caused by a lazy-loaded hero image in ${image.file}:${image.line}`
        : `LCP image is not prioritized in ${image.file}:${image.line}`,
      category: "images",
      severity,
      confidence: match.confidence,
      status: "confirmed",
      description: lazy
        ? `The element Lighthouse measured as Largest Contentful Paint is rendered by ${where(image)} with loading="lazy". The browser deliberately delays lazy images until layout, so the most important image on the page starts downloading late.`
        : `The element Lighthouse measured as Largest Contentful Paint is rendered by ${where(image)} without ${isNextImage ? "the priority prop" : 'fetchpriority="high"'}, so the browser does not know it is the most important image and requests it with normal priority.`,
      evidence,
      evidenceRefs: [
        { fileId: l.fileId, source: "lighthouse", path: "audits.largest-contentful-paint-element", metric: "LCP" },
        { fileId: src.fileId, source: "source-code", path: `${image.file}:${image.line}` },
      ],
      impact: "Users wait longer to see the main content of the page; LCP is a Core Web Vital that affects search ranking and conversion.",
      recommendation: lazy
        ? `Remove loading="lazy" from this image${isNextImage ? " and add the priority prop" : ' and add fetchpriority="high"'}. Keep lazy-loading for images below the fold.`
        : isNextImage
          ? "Add the priority prop to this next/image so it is preloaded with high priority."
          : 'Add fetchpriority="high" (and consider a <link rel="preload" as="image">) for this image.',
      suggestedFix: isNextImage
        ? `// ${image.file}:${image.line}\n<Image src={…} alt="${image.alt ?? "…"}" priority sizes="100vw" />`
        : `<!-- ${image.file}:${image.line} -->\n<img src="${image.src ?? "…"}" alt="${image.alt ?? "…"}" fetchpriority="high" />`,
      sourceReference: `${image.file}:${image.line}`,
      severityRationale: lazy
        ? `Linked to measured LCP: the LCP rating sets the severity (${lcp.severity}); confirmed because Lighthouse's LCP element maps to this code by ${match.how}.`
        : `Missing prioritization on the measured LCP element is rated medium; confirmed because the element maps to this code by ${match.how}.`,
      dedupeKey: `lcp-image:${l.url ?? l.fileId}`,
      analyzerId: "source-code",
    });
  }
  return findings;
}

// ------------------------------------------------------------------ images

function imageFindings(src: SourceCodeAnalysis, reports: LighthouseMetrics[]): PerformanceFinding[] {
  const findings: PerformanceFinding[] = [];

  // Lighthouse image opportunities located in source.
  const byKey = new Map<string, SourceImage[]>();
  for (const img of src.images) {
    const key = assetKey(img.src);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), img]);
  }
  for (const l of reports) {
    const located: { url: string; wasted?: number; audit: string; images: SourceImage[] }[] = [];
    for (const opp of l.imageOpportunities) {
      for (const item of opp.items) {
        const key = assetKey(item.url);
        const imgs = key ? byKey.get(key) : undefined;
        if (imgs) located.push({ url: item.url, wasted: item.wastedBytes, audit: opp.title, images: imgs });
      }
    }
    if (located.length === 0) continue;
    const wasted = located.reduce((sum, x) => sum + (x.wasted ?? 0), 0);
    const decision = severityForOpportunity({ bytes: wasted });
    findings.push({
      id: `src-image-waste-${l.fileId}`,
      title: `${located.length} image(s) flagged by Lighthouse found in your components`,
      category: "images",
      severity: decision?.severity ?? "low",
      confidence: 0.85,
      status: "confirmed",
      description: "Lighthouse reported these images as wasting bytes. They are rendered by the components below, so the fix belongs there.",
      evidence: located.slice(0, MAX_LOCATIONS).flatMap((x) => [
        `${x.url} — ${x.audit}${x.wasted !== undefined ? ` (Lighthouse estimate: ${formatBytes(x.wasted)} wasted)` : ""}`,
        ...x.images.slice(0, 3).map((i) => `   used at ${where(i)} → ${i.snippet ?? ""}`),
      ]),
      evidenceRefs: located.slice(0, MAX_LOCATIONS).flatMap((x) => [
        { fileId: l.fileId, source: "lighthouse" as const, path: "imageOpportunities", resource: x.url },
        { fileId: src.fileId, source: "source-code" as const, path: `${x.images[0]!.file}:${x.images[0]!.line}` },
      ]),
      impact: "Unoptimized images compete with critical resources for bandwidth and delay rendering, especially on mobile networks.",
      recommendation:
        src.framework === "nextjs"
          ? "Render these with next/image (automatic resizing and AVIF/WebP) and make sure image optimization is not disabled in next.config."
          : "Serve resized AVIF/WebP versions (an image CDN or build-time conversion) with width/height and srcset.",
      suggestedFix: src.framework === "nextjs" ? `import Image from "next/image";\n<Image src="/images/promo-banner.png" alt="Promo" width={1200} height={400} />` : undefined,
      sourceReference: `${located[0]!.images[0]!.file}:${located[0]!.images[0]!.line}`,
      severityRationale: decision ? decision.rationale : "Matched Lighthouse image items with small estimated savings.",
      dedupeKey: `source-image-waste:${l.url ?? l.fileId}`,
      analyzerId: "source-code",
    });
  }

  if (src.framework === "nextjs" && src.config.imagesUnoptimized) {
    const measured = reports.flatMap((l) => l.imageOpportunities).filter((o) => o.items.length > 0);
    const wasted = measured.reduce((s, o) => s + (o.estimatedSavingsBytes ?? 0), 0);
    findings.push({
      id: `src-next-images-unoptimized-${src.fileId}`,
      title: "Next.js image optimization is disabled in next.config",
      category: "images",
      severity: measured.length > 0 ? (severityForOpportunity({ bytes: wasted })?.severity ?? "low") : "medium",
      confidence: measured.length > 0 ? 0.85 : 0.7,
      status: measured.length > 0 ? "confirmed" : "potential",
      description: "images.unoptimized is true, so every next/image is served as the original file: no resizing for the device and no AVIF/WebP conversion.",
      evidence: [
        "next.config: images.unoptimized = true",
        ...(measured.length > 0 ? [`Lighthouse image opportunities in the uploaded report: ${measured.map((o) => o.title).join("; ")}${wasted ? ` (Lighthouse estimate: ${formatBytes(wasted)})` : ""}.`] : []),
      ],
      evidenceRefs: [{ fileId: src.fileId, source: "source-code", path: "next.config" }],
      impact: "Mobile users download desktop-sized images in legacy formats, slowing LCP and wasting data.",
      recommendation: "Remove images.unoptimized (or configure a loader for your image CDN). If it was set for static export, use a custom loader instead.",
      suggestedFix: `// next.config.js\nmodule.exports = {\n  images: { formats: ["image/avif", "image/webp"] },\n};`,
      sourceReference: "next.config",
      severityRationale: measured.length > 0 ? "Confirmed by Lighthouse image opportunities; severity follows the opportunity rule." : "Static configuration finding without runtime evidence: medium.",
      dedupeKey: `next-images-unoptimized:${src.fileId}`,
      analyzerId: "source-code",
    });
  }

  {
    // SVGs and data URIs gain nothing from next/image; server-rendered OG images need plain <img>.
    const plain = src.images.filter(
      (i) => i.tag === "img" && i.inNextApp && i.runtime !== "server" && !/\.svg$|^data:/i.test(i.src ?? "") && !/logo|icon/i.test(i.alt ?? ""),
    );
    if (plain.length > 0) {
      findings.push({
        id: `src-plain-img-${src.fileId}`,
        title: `${plain.length} plain <img> element(s) bypass next/image`,
        category: "images",
        severity: "low",
        confidence: 0.6,
        status: "potential",
        description: "Plain <img> tags are not resized or converted to modern formats, and without width/height they can cause layout shifts.",
        evidence: locationEvidence(plain),
        evidenceRefs: locationRefs(src.fileId, plain),
        impact: "Potentially larger image downloads and layout shifts. Small icons and SVGs are usually fine as <img>.",
        recommendation: "Use next/image for photos and large images. Keep <img> for tiny icons, SVGs and images that are already optimized by a CDN.",
        suggestedFix: `import Image from "next/image";\n<Image src="/images/photo.jpg" alt="…" width={800} height={600} />`,
        sourceReference: `${plain[0]!.file}:${plain[0]!.line}`,
        severityRationale: "Static pattern without runtime evidence: low.",
        dedupeKey: `plain-img:${src.fileId}`,
        analyzerId: "source-code",
      });
    }
  }
  return findings;
}

// ------------------------------------------------------------------ scripts

function urlKey(url: string): string | undefined {
  try {
    const u = new URL(url, "https://relative.invalid");
    return `${u.host}${u.pathname}`.toLowerCase();
  } catch {
    return undefined;
  }
}

function scriptFindings(src: SourceCodeAnalysis, reports: LighthouseMetrics[]): PerformanceFinding[] {
  const blocking = src.scripts.filter(
    (s) => s.src && ((s.tag === "script" && !s.async && !s.defer) || (s.tag === "Script" && s.strategy === "beforeInteractive")),
  );
  if (blocking.length === 0) return [];

  // Link to Lighthouse render-blocking / unused-JS items by host + path.
  const measured: string[] = [];
  let measuredMs = 0;
  let measuredBytes = 0;
  for (const l of reports) {
    for (const opp of [l.renderBlockingResources, l.unusedJavaScript]) {
      for (const item of opp?.items ?? []) {
        const key = urlKey(item.url);
        const script = blocking.find((s) => key && urlKey(s.src!) === key);
        if (script) {
          measuredMs += item.wastedMs ?? 0;
          measuredBytes += item.wastedBytes ?? 0;
          measured.push(
            `Lighthouse "${opp!.title}": ${item.url}${item.wastedMs ? ` (${formatMs(item.wastedMs)} blocking)` : ""}${item.wastedBytes ? ` (${formatBytes(item.wastedBytes)} unused)` : ""} → loaded at ${where(script)}`,
          );
        }
      }
    }
  }
  const confirmed = measured.length > 0;
  // Severity uses only the savings Lighthouse reported for these exact URLs.
  const decision = confirmed ? severityForOpportunity({ ms: measuredMs, bytes: measuredBytes }) : null;

  return [
    {
      id: `src-blocking-scripts-${src.fileId}`,
      title: `${blocking.length} third-party script(s) load synchronously`,
      category: "render-blocking",
      severity: maxSeverity("medium", decision?.severity ?? "medium"),
      confidence: confirmed ? 0.85 : 0.65,
      status: confirmed ? "confirmed" : "potential",
      description: "A <script src> without async/defer (or next/script with beforeInteractive) stops HTML parsing until the script downloads and runs.",
      evidence: [...measured, ...locationEvidence(blocking)],
      evidenceRefs: locationRefs(src.fileId, blocking),
      impact: "Delays first paint and interactivity; third-party servers add their own latency and can stall the page entirely if slow.",
      recommendation:
        src.framework === "nextjs"
          ? 'Load third-party scripts with next/script and strategy="afterInteractive" or "lazyOnload" (e.g. chat widgets, analytics).'
          : "Add async (independent scripts) or defer (order-dependent scripts), or inject non-critical widgets after the page has loaded.",
      suggestedFix:
        src.framework === "nextjs"
          ? `import Script from "next/script";\n<Script src="${blocking[0]!.src}" strategy="lazyOnload" />`
          : `<script src="${blocking[0]!.src}" defer></script>`,
      sourceReference: `${blocking[0]!.file}:${blocking[0]!.line}`,
      severityRationale: confirmed
        ? `A synchronous third-party script is rated at least medium (it blocks parsing by definition); confirmed by Lighthouse items for the same URL.${decision ? ` ${decision.rationale}` : ""}`
        : "A synchronous third-party script blocks HTML parsing: medium. Potential until a Lighthouse report shows the same URL.",
      dedupeKey: `blocking-scripts:${src.fileId}`,
      analyzerId: "source-code",
    },
  ];
}

// ------------------------------------------------------------------ heavy imports

function heavyImportFindings(src: SourceCodeAnalysis, reports: LighthouseMetrics[]): PerformanceFinding[] {
  const tbt = reports.find((l) => l.tbtMs !== undefined);
  const tbtThreshold = tbt ? thresholdsFor(tbt.formFactor).find((t) => t.key === "tbtMs")! : undefined;
  const tbtPoor = tbt && tbtThreshold ? rateMetric(tbt.tbtMs!, tbtThreshold) !== "good" : false;
  const unusedJs = reports.find((l) => l.unusedJavaScript?.estimatedSavingsBytes)?.unusedJavaScript;

  const byPackage = new Map<string, typeof src.heavyImports>();
  for (const imp of src.heavyImports) {
    const advice = HEAVY_PACKAGES.get(imp.packageName);
    if (!advice || imp.runtime === "server") continue;
    if (imp.kind === "dynamic" || imp.importerLoadedLazily) continue; // already code-split
    if (advice.strategy === "replace" && advice.subpathIsFine && imp.specifier !== imp.packageName) continue;
    if (advice.strategy === "namespace-only" && imp.style !== "namespace" && imp.style !== "side-effect") continue;
    byPackage.set(imp.packageName, [...(byPackage.get(imp.packageName) ?? []), imp]);
  }

  const findings: PerformanceFinding[] = [];
  for (const [pkg, imports] of byPackage) {
    const advice = HEAVY_PACKAGES.get(pkg)!;
    const certainClient = imports.some((i) => i.runtime === "client");
    const runtimeEvidence: string[] = [];
    if (tbtPoor && tbt && tbtThreshold) runtimeEvidence.push(`Runtime context: Total Blocking Time measured at ${formatMetric(tbt.tbtMs!, tbtThreshold)} in the uploaded Lighthouse report (main-thread work, which large JavaScript contributes to).`);
    if (unusedJs?.estimatedSavingsBytes) runtimeEvidence.push(`Runtime context: Lighthouse estimates ${formatBytes(unusedJs.estimatedSavingsBytes)} of unused JavaScript on load.`);

    const severity: Severity = certainClient && advice.strategy !== "namespace-only" ? "medium" : "low";
    const version = src.dependencies[pkg];
    const verb = advice.strategy === "split" ? "loaded eagerly" : advice.strategy === "namespace-only" ? "imported in full" : "bundled";
    findings.push({
      id: `src-heavy-${pkg.replace(/[^a-z0-9]+/gi, "-")}-${src.fileId}`,
      title: `Large library "${pkg}" is ${verb} in ${imports.length} file(s)`,
      category: "bundle",
      severity,
      confidence: certainClient ? (runtimeEvidence.length ? 0.75 : 0.7) : 0.5,
      status: "potential",
      description: `${advice.advice}${certainClient ? "" : " Note: these files could not be proven to run in the browser (e.g. App Router Server Components); if they only run on the server, they do not affect page load."}`,
      evidence: [`package.json: ${pkg}${version ? `@${version}` : ""} (${advice.category})`, ...locationEvidence(imports), ...runtimeEvidence],
      evidenceRefs: locationRefs(src.fileId, imports),
      impact: "Large libraries in the initial bundle increase download, parse and execution time, which delays interactivity (TBT/INP), especially on mid-range phones.",
      recommendation:
        advice.strategy === "split"
          ? src.framework === "nextjs"
            ? `Load the components that use ${pkg} with next/dynamic so they are split into a separate chunk and fetched only when rendered.`
            : `Load the components that use ${pkg} with React.lazy and Suspense.`
          : advice.strategy === "namespace-only"
            ? `Import only what you use from ${pkg} instead of the whole package.`
            : advice.advice,
      suggestedFix: heavyFix(pkg, advice.strategy, src.framework, imports[0]!.file),
      sourceReference: `${imports[0]!.file}:${imports[0]!.line}`,
      severityRationale: certainClient
        ? "Static evidence that a known-large library is in client code: medium (capped; bundle measurements are needed to confirm its size impact)."
        : "Static evidence only, and the importing files may be server-only: low.",
      dedupeKey: `heavy:${pkg}`,
      analyzerId: "source-code",
    });
  }
  return findings;
}

// ------------------------------------------------------------------ React patterns

function patternFindings(src: SourceCodeAnalysis, reports: LighthouseMetrics[], network: NetworkMetrics[] = []): PerformanceFinding[] {
  const grouped = new Map<string, typeof src.patterns>();
  for (const p of src.patterns) grouped.set(p.ruleId, [...(grouped.get(p.ruleId) ?? []), p]);

  const tbt = reports.find((l) => l.tbtMs !== undefined);
  const tbtThreshold = tbt ? thresholdsFor(tbt.formFactor).find((t) => t.key === "tbtMs")! : undefined;

  const findings: PerformanceFinding[] = [];
  for (const [ruleId, matches] of grouped) {
    const rule = SOURCE_RULES[ruleId];
    if (!rule || (rule.frameworks && !rule.frameworks.includes(src.framework))) continue;
    const extra: string[] = [];
    let severity = rule.severity;
    if (ruleId === "use-client-route" && tbt && tbtThreshold && rateMetric(tbt.tbtMs!, tbtThreshold) !== "good") {
      extra.push(`Runtime context: Total Blocking Time measured at ${formatMetric(tbt.tbtMs!, tbtThreshold)} in the uploaded Lighthouse report.`);
      severity = maxSeverity(severity, "medium");
    }
    const measured = ruleId === "client-fetch-in-effect" ? measuredEffectFetches(src, matches, network) : undefined;
    if (measured) {
      extra.push(...measured.evidence);
      if (measured.slowOrRepeated) severity = maxSeverity(severity, "medium");
    }
    const confirmed = measured !== undefined;
    findings.push({
      id: `src-${ruleId}-${src.fileId}`,
      title: `${rule.title}${matches.length > 1 ? ` (${matches.length} places)` : ""}`,
      category: rule.category,
      severity,
      confidence: confirmed ? 0.8 : rule.confidence,
      status: confirmed ? "confirmed" : "potential",
      description: confirmed
        ? `${matches[0]!.message} Confirmed by the uploaded HAR recording, which shows these requests during the page load.`
        : `${matches[0]!.message} Found by static analysis; verify with the React DevTools Profiler before treating it as a measured problem.`,
      evidence: [...locationEvidence(matches), ...extra],
      evidenceRefs: [...locationRefs(src.fileId, matches), ...(measured?.refs ?? [])],
      impact: rule.impact,
      recommendation: rule.recommendation,
      suggestedFix: rule.fix?.(src.framework),
      sourceReference: `${matches[0]!.file}:${matches[0]!.line}`,
      severityRationale: confirmed
        ? `Static rule "${ruleId}" is rated ${rule.severity}${severity !== rule.severity ? `, raised to ${severity} because the recorded request is slow (over ${formatMs(SLOW_EFFECT_FETCH_MS)}) or repeated` : ""}. Confirmed: the HAR recording contains the request made at this line.`
        : `Static rule "${ruleId}" is rated ${rule.severity}${severity !== rule.severity ? `, raised to ${severity} because related runtime metrics are poor` : ""}. Static findings stay "potential" until runtime evidence confirms them.`,
      dedupeKey: `pattern:${ruleId}:${src.fileId}`,
      analyzerId: "source-code",
    });
  }
  return findings;
}

/** A client-side effect fetch that finishes later than this into the page load is worth fixing first. */
const SLOW_EFFECT_FETCH_MS = 1000;

/**
 * HAR requests made by the fetch calls inside the matched effects. Returns undefined when none was
 * recorded, so the finding stays "potential".
 */
function measuredEffectFetches(
  src: SourceCodeAnalysis,
  effects: SourceCodeAnalysis["patterns"],
  network: NetworkMetrics[],
): { evidence: string[]; refs: EvidenceRef[]; slowOrRepeated: boolean } | undefined {
  const inEffects = (src.apiCalls ?? []).filter((c) => c.inEffect && effects.some((e) => e.file === c.file && e.component === c.component));
  if (!inEffects.length) return undefined;
  const evidence: string[] = [];
  const refs: EvidenceRef[] = [];
  let slowOrRepeated = false;
  for (const har of network) {
    const byPath = new Map<string, NetworkMetrics["requests"]>();
    for (const r of har.requests) {
      if (!r.resourceType || !["fetch", "xhr"].includes(r.resourceType)) continue;
      const sites = callSitesFor(r, [src]);
      if (!sites.some((s) => inEffects.some((c) => c.file === s.file && c.line === s.line))) continue;
      const key = `${r.method} ${requestPath(r.url)}`;
      byPath.set(key, [...(byPath.get(key) ?? []), r]);
    }
    for (const [key, reqs] of byPath) {
      const first = reqs[0]!;
      const end = Math.max(...reqs.map((r) => (r.startedAtMs ?? 0) + (r.totalMs ?? 0)));
      if (reqs.length > 1 || end > SLOW_EFFECT_FETCH_MS) slowOrRepeated = true;
      evidence.push(
        `Measured in HAR: ${key} started ${first.startedAtMs !== undefined ? `${formatMs(first.startedAtMs)} into the page load` : "during the page load"}${first.totalMs !== undefined ? ` and took ${formatMs(first.totalMs)}` : ""}${reqs.length > 1 ? ` (requested ${reqs.length} times)` : ""}.`,
      );
      refs.push({ fileId: har.fileId, source: "har", path: `log.entries[${first.index}]`, resource: first.url });
    }
  }
  return evidence.length ? { evidence: evidence.slice(0, 5), refs: refs.slice(0, 5), slowOrRepeated } : undefined;
}

const REPLACE_FIXES: Record<string, string> = {
  lodash: `// Before: pulls in all of lodash\nimport _ from "lodash";\n_.debounce(fn, 300);\n\n// After: only the method you use\nimport debounce from "lodash/debounce";\ndebounce(fn, 300);`,
  moment: `// Before\nimport moment from "moment";\nmoment(date).fromNow();\n\n// After (dayjs has a moment-compatible API)\nimport dayjs from "dayjs";\nimport relativeTime from "dayjs/plugin/relativeTime";\ndayjs.extend(relativeTime);\ndayjs(date).fromNow();`,
};

function heavyFix(pkg: string, strategy: string, framework: string, file: string): string | undefined {
  if (strategy === "replace") return REPLACE_FIXES[pkg];
  if (strategy === "namespace-only") return `// Before\nimport * as Lib from "${pkg}";\n\n// After: named imports are tree-shaken\nimport { OnlyWhatYouUse } from "${pkg}";`;
  const component = file.split("/").pop()!.replace(/\.[jt]sx?$/, "");
  return framework === "nextjs"
    ? `// In the parent that renders <${component} />\nimport dynamic from "next/dynamic";\nconst ${component} = dynamic(() => import("./${component}"), {\n  loading: () => <div style={{ height: 300 }} />, // reserve space to avoid layout shift\n});`
    : `import { lazy, Suspense } from "react";\nconst ${component} = lazy(() => import("./${component}"));\n\n<Suspense fallback={<div style={{ height: 300 }} />}>\n  <${component} />\n</Suspense>`;
}
