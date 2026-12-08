import { createServer } from "node:http";
import { createPlatform } from "./app.js";
import { DEMO_USERS } from "./infrastructure/auth/jwt-service.js";
import { DEMO_PROJECTS } from "./infrastructure/persistence/in-memory-project-repository.js";
import { attachHardenedWsHub } from "./infrastructure/websocket/ws-hub.js";
import { createLogger } from "./shared/observability/logger.js";

const port = Number(process.env.PORT ?? "3000");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const logger = createLogger("server");
const platform = createPlatform();
const server = createServer(platform.app);

const wsHub = attachHardenedWsHub(server, {
  jwt: platform.jwt,
  denylist: platform.denylist,
  metrics: platform.metrics
});

platform.mediaService.setRealtimeNotifier((ownerId, event) => {
  wsHub.notifyUser(ownerId, event);
});
platform.setWsStatsProvider(() => wsHub.getStats());

async function seedInitialGallery(): Promise<void> {
  if (process.env.SEED_DEMO_MEDIA === "false") return;
  await platform.mediaService.uploadSampleScene({
    ownerId: DEMO_USERS.adminId,
    projectId: DEMO_PROJECTS.adminProject,
    theme: "traffic",
    correlationId: "seed-admin-traffic"
  });
  await platform.mediaService.uploadSampleScene({
    ownerId: DEMO_USERS.analystId,
    projectId: DEMO_PROJECTS.analystProject,
    theme: "retail",
    correlationId: "seed-analyst-retail"
  });
}

server.listen(port, () => {
  logger.info("HTTP API & Hardened WebSocket server listening", {
    port,
    wsEndpoint: `ws://localhost:${port}/ws`
  });
  void seedInitialGallery();
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("Graceful shutdown started", { signal });
  wsHub.close();
  server.close(() => {
    logger.info("HTTP & WebSocket server closed");
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
