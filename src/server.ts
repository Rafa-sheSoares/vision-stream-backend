import { createApp } from "./app.js";
import { createLogger } from "./shared/observability/logger.js";

const port = Number(process.env.PORT ?? "3000");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const logger = createLogger("server");
const app = createApp();

const server = app.listen(port, () => {
  logger.info("HTTP API server listening", { port });
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("Graceful shutdown started", { signal });
  server.close(() => {
    logger.info("HTTP API server closed");
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
