import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import type { LLMProvider } from "@afi/ai-engine";
import { createDefaultAnalysisEngine } from "@afi/analysis-engine";
import { createDefaultAdapterRegistry } from "@afi/data-adapters";
import { scanSource } from "@afi/source-scanner";
import Fastify, { type FastifyInstance } from "fastify";
import { providerFromEnv } from "./ai/provider-factory.js";
import type { AppConfig } from "./config/env.js";
import { registerErrorHandler } from "./middleware/error-handler.js";
import { analyzeRoutes } from "./routes/analyze.js";
import { healthRoutes } from "./routes/health.js";
import { InvestigationService } from "./services/investigation.service.js";

export interface BuildAppOptions {
  /** Overrides the provider derived from the environment (used by tests). `null` disables AI. */
  provider?: LLMProvider | null;
  logger?: boolean;
}

export async function buildApp(config: AppConfig, options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const { env, limits } = config;
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            // Never log credentials or cookies.
            redact: ["req.headers.authorization", "req.headers.cookie", "req.headers[\"x-goog-api-key\"]"],
          },
    bodyLimit: limits.maxSourceBundleBytes + 1024 * 1024,
  });

  registerErrorHandler(app);

  await app.register(cors, {
    methods: ["GET", "POST"],
    origin: (origin, cb) => cb(null, isAllowedOrigin(origin, env.ALLOWED_EXTENSION_IDS, env.NODE_ENV)),
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW,
    allowList: env.NODE_ENV === "test" ? () => true : undefined,
  });

  await app.register(multipart, {
    limits: {
      files: limits.maxFiles,
      fileSize: Math.max(limits.maxJsonFileBytes, limits.maxZipFileBytes, limits.maxSourceBundleBytes),
      fields: 10,
      fieldSize: 1024,
      parts: limits.maxFiles + 10,
    },
  });

  const provider = options.provider !== undefined ? options.provider : providerFromEnv(env);
  const service = new InvestigationService(
    createDefaultAdapterRegistry({ sourceScanner: scanSource }),
    createDefaultAnalysisEngine(),
    provider,
  );

  await app.register(healthRoutes(config, provider));
  await app.register(analyzeRoutes(service, config));

  return app;
}

/**
 * Allows requests with no Origin (curl, server-to-server), the configured Chrome extension IDs
 * (or any extension when none are configured), and localhost origins outside production.
 */
export function isAllowedOrigin(origin: string | undefined, extensionIds: string[], nodeEnv: string): boolean {
  if (!origin) return true;
  if (origin.startsWith("chrome-extension://")) {
    const id = origin.slice("chrome-extension://".length);
    return extensionIds.length === 0 || extensionIds.includes(id);
  }
  if (nodeEnv !== "production") {
    try {
      const host = new URL(origin).hostname;
      return host === "localhost" || host === "127.0.0.1";
    } catch {
      return false;
    }
  }
  return false;
}
