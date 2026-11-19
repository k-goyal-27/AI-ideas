import { z } from "zod";

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string(),
  ai: z.object({
    provider: z.string(),
    model: z.string().optional(),
    isLocal: z.boolean(),
    enabled: z.boolean(),
  }),
  limits: z.object({
    maxFiles: z.number().int(),
    maxJsonFileBytes: z.number().int(),
    maxZipFileBytes: z.number().int(),
    maxSourceBundleBytes: z.number().int(),
  }),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** Non-file fields of the multipart POST /api/analyze request. */
export const AnalyzeFieldsSchema = z.object({
  useAI: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  projectName: z.string().max(120).optional(),
});
export type AnalyzeFields = z.infer<typeof AnalyzeFieldsSchema>;
