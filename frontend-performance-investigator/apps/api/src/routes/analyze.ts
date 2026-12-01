import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config/env.js";
import { createAnalyzeController } from "../controllers/analyze.controller.js";
import type { InvestigationService } from "../services/investigation.service.js";

export function analyzeRoutes(service: InvestigationService, config: AppConfig) {
  return async (app: FastifyInstance) => {
    app.post("/api/analyze", createAnalyzeController(service, config));
  };
}
