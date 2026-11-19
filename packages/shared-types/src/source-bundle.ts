import { z } from "zod";

/*
 * The "source bundle" is how developer-selected source code travels from the extension to the API:
 * a JSON document holding only allow-listed text files. The same path rules are applied in the
 * browser (before anything is read) and again on the server (never trusting the client).
 */

export const SOURCE_BUNDLE_KIND = "afi-source-bundle";
export const SOURCE_BUNDLE_FILE_SUFFIX = ".afi-source.json";

export const SOURCE_LIMITS = {
  maxFiles: 4000,
  maxFileBytes: 400 * 1024,
  maxTotalBytes: 18 * 1024 * 1024,
} as const;

const CODE_EXTENSIONS = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"];
const CONFIG_FILES = /^(?:package\.json|next\.config\.(?:js|mjs|cjs|ts))$/;

/** Directories that are never read: dependencies, build output, VCS, caches. */
export const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".next",
  ".nuxt",
  "dist",
  "build",
  "out",
  ".git",
  ".svn",
  ".turbo",
  ".vercel",
  ".netlify",
  ".cache",
  "coverage",
  "storybook-static",
  ".storybook",
  "__mocks__",
  "__tests__",
  "e2e",
  "cypress",
  "playwright",
  ".yarn",
  ".pnpm-store",
  "vendor",
  "public",
]);

const IGNORED_FILE = /(?:\.(?:test|spec|stories|story|e2e)\.[cm]?[jt]sx?$)|(?:\.d\.ts$)|(?:\.min\.js$)|(?:^\.env)|(?:\.(?:pem|key|p12|pfx|crt|cer)$)|(?:^id_[rd]sa)/i;

export type SourcePathDecision = { include: true } | { include: false; reason: "ignored-directory" | "ignored-file" | "unsupported-type" | "unsafe-path" };

/** Decides whether a relative path may be read and uploaded. Pure, so the browser and server agree. */
export function classifySourcePath(relativePath: string): SourcePathDecision {
  const path = relativePath.replace(/\\/g, "/");
  if (!path || path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) {
    return { include: false, reason: "unsafe-path" };
  }
  const segments = path.split("/");
  const fileName = segments[segments.length - 1]!;
  if (segments.slice(0, -1).some((dir) => IGNORED_DIRECTORIES.has(dir))) return { include: false, reason: "ignored-directory" };
  if (IGNORED_FILE.test(fileName)) return { include: false, reason: "ignored-file" };
  if (CONFIG_FILES.test(fileName)) return { include: true };
  if (CODE_EXTENSIONS.some((ext) => fileName.endsWith(ext))) return { include: true };
  return { include: false, reason: "unsupported-type" };
}

/** True for directory names that a folder walk should not descend into. */
export function isIgnoredDirectory(name: string): boolean {
  return IGNORED_DIRECTORIES.has(name);
}

export const SourceBundleSchema = z.object({
  kind: z.literal(SOURCE_BUNDLE_KIND),
  version: z.literal(1),
  rootName: z.string().max(200),
  createdAt: z.string(),
  skipped: z.object({
    ignoredDirectories: z.number().int().nonnegative(),
    ignoredFiles: z.number().int().nonnegative(),
    tooLarge: z.number().int().nonnegative(),
  }),
  files: z
    .array(z.object({ path: z.string().max(500), content: z.string() }))
    .max(SOURCE_LIMITS.maxFiles),
});
export type SourceBundle = z.infer<typeof SourceBundleSchema>;
