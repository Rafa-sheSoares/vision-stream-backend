import { Router, type RequestHandler } from "express";
import { Counter, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export interface MetricsCollector {
  registry: Registry;
  recordHttpMiddleware: RequestHandler;
  metricsRouter: Router;
}

export function createMetricsCollector(prefix = "visionstream_"): MetricsCollector {
  const registry = new Registry();

  collectDefaultMetrics({
    register: registry,
    prefix
  });

  const httpRequestsTotal = new Counter({
    name: `${prefix}http_requests_total`,
    help: "Total number of HTTP requests processed",
    labelNames: ["method", "route", "status_code"] as const,
    registers: [registry]
  });

  const httpRequestDurationSeconds = new Histogram({
    name: `${prefix}http_request_duration_seconds`,
    help: "HTTP request latency in seconds",
    labelNames: ["method", "route", "status_code"] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [registry]
  });

  const recordHttpMiddleware: RequestHandler = (req, res, next) => {
    const startNs = process.hrtime.bigint();

    res.on("finish", () => {
      const durationSec = Number(process.hrtime.bigint() - startNs) / 1_000_000_000;
      const routePath = req.route?.path
        ? `${req.baseUrl || ""}${String(req.route.path)}`
        : req.path === "/metrics" || req.path === "/health"
          ? req.path
          : "unmatched";
      const labels = {
        method: req.method,
        route: routePath,
        status_code: String(res.statusCode)
      };

      httpRequestsTotal.inc(labels);
      httpRequestDurationSeconds.observe(labels, durationSec);
    });

    next();
  };

  const metricsRouter = Router();
  metricsRouter.get("/metrics", async (_req, res) => {
    res.setHeader("Content-Type", registry.contentType);
    res.status(200).send(await registry.metrics());
  });

  return {
    registry,
    recordHttpMiddleware,
    metricsRouter
  };
}
