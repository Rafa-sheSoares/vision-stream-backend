import { Router, type RequestHandler } from "express";
import type { MediaService } from "../../application/media/media-service.js";
import type { CircuitState } from "../../infrastructure/resilience/circuit-breaker.js";
import { requirePermission } from "./auth-middleware.js";

export function createSystemRoutes(
  media: MediaService,
  requireAuth: RequestHandler,
  getWsStats?: () => Record<string, unknown>
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/diagnostics", requirePermission("projects:read"), (_req, res) => {
    res.status(200).json(media.getDiagnostics(getWsStats?.()));
  });

  router.post("/fault-simulation", requirePermission("media:reprocess"), (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const simulatedFailures =
      typeof body.simulatedFailures === "number" ? body.simulatedFailures : undefined;
    const circuitState =
      body.circuitState === "CLOSED" ||
      body.circuitState === "OPEN" ||
      body.circuitState === "HALF_OPEN"
        ? (body.circuitState as CircuitState)
        : undefined;

    const result = media.configureFaultSimulation({ simulatedFailures, circuitState });
    res.status(200).json(result);
  });

  return router;
}
