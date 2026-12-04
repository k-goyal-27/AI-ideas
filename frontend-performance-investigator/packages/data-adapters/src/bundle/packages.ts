/*
 * Package attribution from module paths, shared by every bundle source
 * (webpack stats, live recordings).
 */

/** Drops loader prefixes (`babel-loader!./x.js`), webpack URL schemes and the concatenation suffix (`+ 3 modules`). */
export function cleanModuleName(name: string): string {
  return (name.split("!").pop() ?? name)
    .replace(/^webpack(?:-internal)?:\/\/\/?/, "") // webpack://_N_E/./x, webpack-internal:///(layer)/./x
    .replace(/^\([^)]*\)\//, "") // webpack layer: `(app-pages-browser)/./x` → `./x`
    .replace(/^[^./(][^/]*\/(?=\.\.?\/)/, "") // webpack namespace: `_N_E/./x` → `./x`
    .replace(/\s\+\s\d+\smodules?$/, "")
    .trim();
}

/** `./node_modules/@scope/pkg/x.js` → `@scope/pkg`; uses the innermost node_modules. */
export function packageOf(moduleName: string): string | undefined {
  const path = cleanModuleName(moduleName).replace(/\\/g, "/");
  const idx = path.lastIndexOf("node_modules/");
  if (idx === -1) return undefined;
  const parts = path.slice(idx + "node_modules/".length).split("/");
  if (!parts[0] || parts[0] === ".vite" || parts[0] === ".pnpm") return undefined;
  return parts[0].startsWith("@") && parts[1] ? `${parts[0]}/${parts[1]}` : parts[0];
}

/** The directory the package is installed in, e.g. `node_modules/foo/node_modules/lodash`. */
export function installPathOf(moduleName: string): string | undefined {
  const path = cleanModuleName(moduleName).replace(/\\/g, "/");
  const pkg = packageOf(path);
  if (!pkg) return undefined;
  const idx = path.lastIndexOf("node_modules/");
  let prefix = path.slice(0, idx + "node_modules/".length + pkg.length).replace(/^(?:\.\.?\/)+/, "").replace(/^\//, "");
  // pnpm keeps every version under .pnpm/<name>@<version>/: keep that part, it is what tells versions apart.
  const pnpm = prefix.match(/node_modules\/\.pnpm\/[^/]+\/node_modules\/.+$/);
  if (pnpm) prefix = pnpm[0];
  return prefix;
}
