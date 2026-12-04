import { AdapterRegistry } from "./core/registry.js";
import { LighthouseAdapter } from "./lighthouse/index.js";
import { HarAdapter } from "./har/har-adapter.js";
import { WebpackStatsAdapter } from "./bundle/webpack-stats-adapter.js";
import { LiveScriptsAdapter } from "./bundle/live-scripts-adapter.js";
import { ReactProfilerAdapter } from "./react-profiler/react-profiler-adapter.js";
import { SourceZipAdapter } from "./source-code/source-zip-adapter.js";
import { SourceBundleAdapter, type SourceScanner } from "./source-code/source-bundle-adapter.js";

export * from "./core/adapter.js";
export * from "./core/registry.js";
export * from "./core/redact.js";
export { DetectionOnlyAdapter } from "./core/detection-only-adapter.js";
export { readJson, isRecord, isZip, hasExtension } from "./core/file-utils.js";
export { packageOf, installPathOf, cleanModuleName } from "./bundle/packages.js";
export { LighthouseAdapter, HarAdapter, WebpackStatsAdapter, LiveScriptsAdapter, ReactProfilerAdapter, SourceZipAdapter, SourceBundleAdapter, type SourceScanner };

export interface DefaultRegistryOptions {
  /** Enables source-code analysis. Without it, source bundles are only detected (e.g. in the browser). */
  sourceScanner?: SourceScanner;
}

/** A registry with every built-in adapter. Order matters: more specific detectors come first. */
export function createDefaultAdapterRegistry(options: DefaultRegistryOptions = {}): AdapterRegistry {
  return new AdapterRegistry()
    .register(new SourceBundleAdapter(options.sourceScanner))
    .register(new LighthouseAdapter())
    .register(new HarAdapter())
    .register(new ReactProfilerAdapter())
    .register(new LiveScriptsAdapter())
    .register(new WebpackStatsAdapter())
    .register(new SourceZipAdapter());
}
