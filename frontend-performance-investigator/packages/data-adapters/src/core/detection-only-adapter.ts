import type { ReportSource } from "@afi/shared-types";
import {
  AdapterNotImplementedError,
  type AdapterOutput,
  type PerformanceDataAdapter,
  type UploadedFile,
  type ValidationResult,
} from "./adapter.js";

/**
 * An adapter that recognises its format but cannot analyze it yet.
 * The registry reports such files as "unsupported-yet" instead of dropping them.
 */
export abstract class DetectionOnlyAdapter implements PerformanceDataAdapter {
  abstract readonly id: string;
  abstract readonly source: ReportSource;
  readonly implemented = false;

  abstract canHandle(file: UploadedFile): boolean;

  validate(): ValidationResult {
    return { valid: false, errors: [`${this.id} is not implemented yet.`], warnings: [] };
  }

  async parse(): Promise<AdapterOutput> {
    throw new AdapterNotImplementedError(this.id);
  }
}
