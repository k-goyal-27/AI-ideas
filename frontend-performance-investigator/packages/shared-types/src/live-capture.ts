import { z } from "zod";

/*
 * Files produced by the extension's "Record this page" mode.
 *
 * A recording yields up to three files that travel through the normal upload pipeline:
 *  - a HAR 1.2 file built from DevTools Protocol network events (no headers, cookies or bodies),
 *  - a React profile in the React DevTools export v5 shape, with an `_afi` block (see below),
 *  - a script-usage file (this schema): every script the page ran, its size and how much of it ran.
 */

export const LIVE_SCRIPTS_KIND = "afi-live-scripts";
export const LIVE_FILE_PREFIX = "live-";

const LiveSourceSchema = z.object({
  /** Module path, e.g. `./node_modules/lodash/lodash.js` or `./src/App.tsx`. */
  name: z.string(),
  /** Characters of generated code attributed to this source (≈ bytes for ASCII). */
  sizeBytes: z.number().nonnegative(),
  unusedBytes: z.number().nonnegative().optional(),
  /** Set when the package cannot be read from the path (e.g. Vite's prebundled `react-dom_client.js`). */
  packageName: z.string().optional(),
});
export type LiveSource = z.infer<typeof LiveSourceSchema>;

export const LiveScriptSchema = z.object({
  url: z.string(),
  /**
   * file   - downloaded JavaScript file (a chunk, or a single module on a Vite dev server)
   * inline - <script> in the HTML
   * eval   - a module evaluated from inside another file (webpack dev builds: `webpack-internal:///…`)
   */
  kind: z.enum(["file", "inline", "eval"]),
  /** Length of the script source as the browser ran it, uncompressed. */
  sizeBytes: z.number().nonnegative(),
  /** Code that never ran during the recording (V8 block coverage). */
  unusedBytes: z.number().nonnegative().optional(),
  /** Bytes over the network, when it was downloaded during the recording. */
  transferBytes: z.number().nonnegative().optional(),
  /** Parsed before the page's load event: part of the initial page load. */
  initial: z.boolean(),
  /** When the script itself is one module (eval modules, Vite dev files). */
  module: LiveSourceSchema.optional(),
  /** Modules inside the file, from its source map. */
  sources: z.array(LiveSourceSchema).optional(),
  /** The file names a source map that could not be loaded. */
  sourceMapError: z.string().optional(),
});
export type LiveScript = z.infer<typeof LiveScriptSchema>;

export const LiveScriptsFileSchema = z.object({
  kind: z.literal(LIVE_SCRIPTS_KIND),
  version: z.literal(1),
  pageUrl: z.string().optional(),
  recordedAt: z.string(),
  durationMs: z.number().nonnegative(),
  scripts: z.array(LiveScriptSchema),
});
export type LiveScriptsFile = z.infer<typeof LiveScriptsFileSchema>;

/** Extra block in a React profile recorded by the extension (absent in React DevTools exports). */
export const LiveReactInfoSchema = z.object({
  source: z.literal("live-page"),
  pageUrl: z.string().optional(),
  reactVersion: z.string().optional(),
  /** React development build: render times are slower than in production. */
  devBuild: z.boolean().optional(),
  /** False for production React builds, which do not measure render durations. */
  timingsAvailable: z.boolean(),
  /** Commits not kept because the recording hit its size cap. */
  droppedCommits: z.number().int().nonnegative().optional(),
});
export type LiveReactInfo = z.infer<typeof LiveReactInfoSchema>;
