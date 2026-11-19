import type { LLMProvider } from "@afi/ai-engine";
import type { HealthResponse } from "@afi/shared-types";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config/env.js";

export const API_VERSION = "0.1.0";

export function healthRoutes(config: AppConfig, provider: LLMProvider | null) {
  return async (app: FastifyInstance) => {
    app.get("/api/health", async (): Promise<HealthResponse> => ({
      status: "ok",
      version: API_VERSION,
      ai: provider
        ? { provider: provider.name, model: provider.model, isLocal: provider.isLocal, enabled: true }
        : { provider: "none", isLocal: true, enabled: false },
      limits: config.limits,
    }));
  };
}
