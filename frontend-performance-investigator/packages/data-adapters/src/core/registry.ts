import type {
  Framework,
  MetricCollectionKey,
  NormalizedPerformanceData,
  ProjectMetadata,
  UploadedFileMetadata,
} from "@afi/shared-types";
import type { AdapterOutput, PerformanceDataAdapter, UploadedFile } from "./adapter.js";

export interface ProcessOptions {
  projectName?: string;
}

const COLLECTIONS: MetricCollectionKey[] = ["lighthouse", "bundle", "reactProfiler", "network", "sourceCode"];

const FRAMEWORK_RANK: Record<Framework, number> = { unknown: 0, react: 1, nextjs: 2 };

/**
 * Holds the registered adapters and turns uploaded files into NormalizedPerformanceData.
 * To add a format, register a new adapter. Nothing here or in the analysis engine changes.
 */
export class AdapterRegistry {
  private readonly adapters: PerformanceDataAdapter[] = [];

  register(adapter: PerformanceDataAdapter): this {
    if (this.adapters.some((a) => a.id === adapter.id)) {
      throw new Error(`Adapter "${adapter.id}" is already registered.`);
    }
    this.adapters.push(adapter);
    return this;
  }

  list(): readonly PerformanceDataAdapter[] {
    return this.adapters;
  }

  /** The first adapter that recognises the file, in registration order. */
  detect(file: UploadedFile): PerformanceDataAdapter | undefined {
    return this.adapters.find((adapter) => {
      try {
        return adapter.canHandle(file);
      } catch {
        return false;
      }
    });
  }

  async process(files: UploadedFile[], options: ProcessOptions = {}): Promise<NormalizedPerformanceData> {
    const data = emptyNormalizedData();
    const projectParts: Partial<ProjectMetadata>[] = [];

    for (const file of files) {
      const meta: UploadedFileMetadata = {
        id: file.id,
        name: file.name,
        size: file.size,
        detectedFormat: null,
        status: "unrecognized",
        messages: [],
      };
      data.files.push(meta);

      const adapter = this.detect(file);
      if (!adapter) {
        meta.messages.push("No adapter recognised this file format.");
        continue;
      }
      meta.detectedFormat = adapter.source;
      meta.adapterId = adapter.id;

      if (!adapter.implemented) {
        meta.status = "unsupported-yet";
        meta.messages.push(`Detected as ${adapter.source}, but analysis for this format is not implemented yet.`);
        continue;
      }

      const validation = adapter.validate(file);
      meta.messages.push(...validation.warnings);
      if (!validation.valid) {
        meta.status = "invalid";
        meta.messages.push(...validation.errors);
        continue;
      }

      try {
        const output = await adapter.parse(file);
        mergeOutput(data, output);
        if (output.project) projectParts.push(output.project);
        meta.status = "parsed";
      } catch (err) {
        meta.status = "invalid";
        meta.messages.push(`Parsing failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    data.project = mergeProject(projectParts, options);
    return data;
  }
}

export function emptyNormalizedData(): NormalizedPerformanceData {
  return {
    project: { framework: "unknown", toolVersions: {} },
    files: [],
    lighthouse: [],
    bundle: [],
    reactProfiler: [],
    network: [],
    sourceCode: [],
  };
}

function mergeOutput(data: NormalizedPerformanceData, output: AdapterOutput): void {
  for (const key of COLLECTIONS) {
    const items = output[key];
    if (items) (data[key] as unknown[]).push(...items);
  }
}

function mergeProject(parts: Partial<ProjectMetadata>[], options: ProcessOptions): ProjectMetadata {
  const project: ProjectMetadata = { framework: "unknown", toolVersions: {} };
  for (const part of parts) {
    project.name ??= part.name;
    project.url ??= part.url;
    project.formFactor ??= part.formFactor;
    Object.assign(project.toolVersions, part.toolVersions);
    if (part.framework && FRAMEWORK_RANK[part.framework] > FRAMEWORK_RANK[project.framework]) {
      project.framework = part.framework;
      project.frameworkEvidence = part.frameworkEvidence;
    }
  }
  if (options.projectName) project.name = options.projectName;
  return project;
}
