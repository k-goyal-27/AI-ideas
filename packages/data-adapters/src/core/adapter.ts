import type {
  MetricCollectionKey,
  NormalizedPerformanceData,
  ProjectMetadata,
  ReportSource,
} from "@afi/shared-types";

/** A file as received from the client. Its content is held in memory and never written to disk. */
export interface UploadedFile {
  id: string;
  name: string;
  size: number;
  mimeType?: string;
  buffer: Uint8Array;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/** What one adapter contributes. The registry merges the outputs of all adapters. */
export type AdapterOutput = Partial<Pick<NormalizedPerformanceData, MetricCollectionKey>> & {
  project?: Partial<ProjectMetadata>;
};

export interface PerformanceDataAdapter {
  /** Stable identifier, e.g. `lighthouse-json`. */
  readonly id: string;
  readonly source: ReportSource;
  /** False for adapters that can only detect their format so far. */
  readonly implemented: boolean;
  /** Cheap format sniffing. Must not throw. */
  canHandle(file: UploadedFile): boolean;
  validate(file: UploadedFile): ValidationResult;
  parse(file: UploadedFile): Promise<AdapterOutput>;
}

export class AdapterNotImplementedError extends Error {
  constructor(adapterId: string) {
    super(`Adapter "${adapterId}" is not implemented yet.`);
    this.name = "AdapterNotImplementedError";
  }
}
