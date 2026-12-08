import express, { type Express, type Router } from "express";
import helmet from "helmet";
import { createLogger } from "./shared/observability/logger.js";
import { createMetricsCollector, type MetricsCollector } from "./shared/observability/metrics.js";
import { correlationMiddleware } from "./presentation/http/correlation-middleware.js";
import { createErrorHandler, notFoundHandler } from "./presentation/http/error-handler.js";
import type { TokenDenylist, UserRepository } from "./domain/auth/auth-types.js";
import type { ProjectRepository } from "./domain/projects/project.js";
import {
  InMemoryTokenDenylist,
  InMemoryUserRepository,
  JwtService
} from "./infrastructure/auth/jwt-service.js";
import { InMemoryProjectRepository } from "./infrastructure/persistence/in-memory-project-repository.js";
import { ProjectService } from "./application/projects/project-service.js";
import { createAuthMiddleware } from "./presentation/http/auth-middleware.js";
import { createAuthRoutes } from "./presentation/http/auth-routes.js";
import { createProjectRoutes } from "./presentation/http/project-routes.js";

export interface AppOptions {
  metrics?: MetricsCollector;
  extraRouter?: Router;
  silentLogs?: boolean;
  jwtService?: JwtService;
  tokenDenylist?: TokenDenylist;
  userRepository?: UserRepository;
  projectRepository?: ProjectRepository;
  hasMediaInProject?: (projectId: string) => Promise<boolean>;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const logger = createLogger("http", options.silentLogs);
  const metrics = options.metrics ?? createMetricsCollector();
  const jwt = options.jwtService ?? new JwtService();
  const denylist = options.tokenDenylist ?? new InMemoryTokenDenylist();
  const users = options.userRepository ?? new InMemoryUserRepository();
  const projectRepo = options.projectRepository ?? new InMemoryProjectRepository();
  const projectService = new ProjectService(
    projectRepo,
    options.hasMediaInProject ?? (async () => false)
  );
  const requireAuth = createAuthMiddleware(jwt, denylist);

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

  app.use("/api/v1/auth", createAuthRoutes(users, jwt, denylist, requireAuth));
  app.use("/api/v1/projects", createProjectRoutes(projectService, requireAuth));

  if (options.extraRouter) {
    app.use(options.extraRouter);
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
