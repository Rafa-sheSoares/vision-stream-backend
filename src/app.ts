import express, { type Express, type Router } from "express";
import helmet from "helmet";
import { createLogger } from "./shared/observability/logger.js";
import { createMetricsCollector, type MetricsCollector } from "./shared/observability/metrics.js";
import { correlationMiddleware } from "./presentation/http/correlation-middleware.js";
import { createErrorHandler, notFoundHandler } from "./presentation/http/error-handler.js";

export interface AppOptions {
  metrics?: MetricsCollector;
  extraRouter?: Router;
  silentLogs?: boolean;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const logger = createLogger("http", options.silentLogs);
  const metrics = options.metrics ?? createMetricsCollector();

  app.use(helmet());
  app.use(correlationMiddleware);
  app.use(metrics.recordHttpMiddleware);
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "vision-stream-backend"
    });
  });

  app.use(metrics.metricsRouter);

  if (options.extraRouter) {
    app.use(options.extraRouter);
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
