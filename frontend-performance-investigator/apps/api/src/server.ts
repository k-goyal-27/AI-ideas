import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";

const config = loadConfig();
const app = await buildApp(config);

let closing = false;
const shutdown = async (reason: string) => {
  if (closing) return;
  closing = true;
  app.log.info({ reason }, "Shutting down");
  await app.close().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
// Terminal tab closed: exit instead of lingering in the background holding the port.
process.on("SIGHUP", () => void shutdown("SIGHUP"));

// If the process that started us (e.g. `tsx watch`) dies, we get re-parented. Exit rather than become an orphan.
const startingParent = process.ppid;
setInterval(() => {
  if (process.ppid !== startingParent) void shutdown("parent process exited");
}, 2000).unref();

try {
  await app.listen({ port: config.env.PORT, host: config.env.HOST });
  app.log.info(`AI provider: ${config.env.AI_PROVIDER}`);
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
    console.error(
      `\n✖ Port ${config.env.PORT} is already in use. Run "pnpm stop:api" and start again, ` +
        `or set PORT=<other port> in .env.\n`,
    );
  } else {
    app.log.error(err);
  }
  process.exit(1);
}
