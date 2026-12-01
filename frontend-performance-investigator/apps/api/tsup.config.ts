import { defineConfig } from "tsup";

// Workspace packages ship TypeScript source, so they are bundled into the server build.
export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm"],
  target: "node20",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  noExternal: [/^@afi\//],
  // The TypeScript compiler (used by the source scanner) is CommonJS and large: load it from node_modules.
  external: ["typescript"],
});
