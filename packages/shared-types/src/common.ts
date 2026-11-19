import { z } from "zod";

export const SeveritySchema = z.enum(["critical", "high", "medium", "low"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const SEVERITY_ORDER: readonly Severity[] = ["critical", "high", "medium", "low"];

/** Kinds of input the platform understands. New formats extend this list. */
export const ReportSourceSchema = z.enum([
  "lighthouse",
  "bundle",
  "react-profiler",
  "har",
  "source-code",
]);
export type ReportSource = z.infer<typeof ReportSourceSchema>;

export const FrameworkSchema = z.enum(["react", "nextjs", "unknown"]);
export type Framework = z.infer<typeof FrameworkSchema>;

export const FormFactorSchema = z.enum(["mobile", "desktop"]);
export type FormFactor = z.infer<typeof FormFactorSchema>;

/**
 * parsed          - an adapter fully processed the file
 * unsupported-yet - the format was recognised but its adapter is not implemented yet
 * invalid         - the format was recognised but the file failed validation
 * unrecognized    - no adapter recognised the file
 */
export const FileStatusSchema = z.enum(["parsed", "unsupported-yet", "invalid", "unrecognized"]);
export type FileStatus = z.infer<typeof FileStatusSchema>;

export const ProjectMetadataSchema = z.object({
  name: z.string().optional(),
  url: z.string().optional(),
  framework: FrameworkSchema,
  /** How the framework was determined, so it is never presented as a guess. */
  frameworkEvidence: z.string().optional(),
  formFactor: FormFactorSchema.optional(),
  toolVersions: z.record(z.string(), z.string()),
});
export type ProjectMetadata = z.infer<typeof ProjectMetadataSchema>;

export const UploadedFileMetadataSchema = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number().int().nonnegative(),
  detectedFormat: ReportSourceSchema.nullable(),
  adapterId: z.string().optional(),
  status: FileStatusSchema,
  messages: z.array(z.string()),
});
export type UploadedFileMetadata = z.infer<typeof UploadedFileMetadataSchema>;

/** Points back to exactly where a piece of evidence came from. */
export const EvidenceRefSchema = z.object({
  fileId: z.string(),
  source: ReportSourceSchema,
  /** Dot path inside the original report, e.g. `audits.largest-contentful-paint.numericValue`. */
  path: z.string(),
  metric: z.string().optional(),
  resource: z.string().optional(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;
