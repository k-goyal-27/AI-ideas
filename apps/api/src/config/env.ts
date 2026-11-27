import { z } from "zod";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(8787),
  HOST: z.string().default("127.0.0.1"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ALLOWED_EXTENSION_IDS: z
    .preprocess(emptyToUndefined, z.string().optional())
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : [])),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_WINDOW: z.string().default("1 minute"),

  MAX_FILES: z.coerce.number().int().positive().default(10),
  MAX_JSON_FILE_MB: z.coerce.number().positive().default(25),
  MAX_ZIP_FILE_MB: z.coerce.number().positive().default(20),
  MAX_SOURCE_BUNDLE_MB: z.coerce.number().positive().default(20),

  AI_PROVIDER: z.enum(["none", "openai-compatible", "gemini"]).default("none"),
  AI_BASE_URL: z.string().url().default("http://localhost:11434/v1"),
  AI_MODEL: z.string().default("qwen2.5-coder:7b"),
  AI_API_KEY: optionalString,
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
});

export type Env = z.infer<typeof EnvSchema>;

export interface AppConfig {
  env: Env;
  limits: { maxFiles: number; maxJsonFileBytes: number; maxZipFileBytes: number; maxSourceBundleBytes: number };
}

export function loadConfig(source: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.AI_PROVIDER === "gemini" && !env.GEMINI_API_KEY) {
    throw new Error("AI_PROVIDER=gemini requires GEMINI_API_KEY.");
  }
  const mb = 1024 * 1024;
  return {
    env,
    limits: {
      maxFiles: env.MAX_FILES,
      maxJsonFileBytes: Math.round(env.MAX_JSON_FILE_MB * mb),
      maxZipFileBytes: Math.round(env.MAX_ZIP_FILE_MB * mb),
      maxSourceBundleBytes: Math.round(env.MAX_SOURCE_BUNDLE_MB * mb),
    },
  };
}
