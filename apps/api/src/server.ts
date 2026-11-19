import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";

const config = loadConfig();
const app = await buildApp(config);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "Shutting down");
  await app.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ port: config.env.PORT, host: config.env.HOST });
  app.log.info(`AI provider: ${config.env.AI_PROVIDER}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
