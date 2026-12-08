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
import { CqrsReadStore, CqrsWriteStore } from "./infrastructure/persistence/cqrs-media-stores.js";
import { CachedMediaStorage } from "./infrastructure/storage/media-storage.js";
import { ResilientEventBus, type RetryPolicy } from "./infrastructure/messaging/event-bus.js";
import { LocalVisionDetector } from "./infrastructure/ai/vision-detector.js";
import { CircuitBreaker, type CircuitBreakerOptions } from "./infrastructure/resilience/circuit-breaker.js";
import { MediaService } from "./application/media/media-service.js";
import { createAuthMiddleware } from "./presentation/http/auth-middleware.js";
import { createAuthRoutes } from "./presentation/http/auth-routes.js";
import { createProjectRoutes } from "./presentation/http/project-routes.js";
import { createMediaRoutes } from "./presentation/http/media-routes.js";
import { createSystemRoutes } from "./presentation/http/system-routes.js";

export interface AppOptions {
  metrics?: MetricsCollector;
  extraRouter?: Router;
  silentLogs?: boolean;
  jwtService?: JwtService;
  tokenDenylist?: TokenDenylist;
  userRepository?: UserRepository;
  projectRepository?: ProjectRepository;
  hasMediaInProject?: (projectId: string) => Promise<boolean>;
  retryPolicy?: RetryPolicy;
  circuitBreakerOptions?: CircuitBreakerOptions;
}

export interface PlatformContext {
  app: Express;
  jwt: JwtService;
  denylist: TokenDenylist;
  metrics: MetricsCollector;
  mediaService: MediaService;
  writeStore: CqrsWriteStore;
  readStore: CqrsReadStore;
  eventBus: ResilientEventBus;
  circuitBreaker: CircuitBreaker;
  setWsStatsProvider: (fn: () => Record<string, unknown>) => void;
}

export function createPlatform(options: AppOptions = {}): PlatformContext {
  const app = express();
  const logger = createLogger("http", options.silentLogs);
  const metrics = options.metrics ?? createMetricsCollector();
  const jwt = options.jwtService ?? new JwtService();
  const denylist = options.tokenDenylist ?? new InMemoryTokenDenylist();
  const users = options.userRepository ?? new InMemoryUserRepository();
  const projectRepo = options.projectRepository ?? new InMemoryProjectRepository();

  const writeStore = new CqrsWriteStore();
  const readStore = new CqrsReadStore();
  const storage = new CachedMediaStorage();
  const eventBus = new ResilientEventBus(options.retryPolicy);
  const detector = new LocalVisionDetector();
  const circuitBreaker = new CircuitBreaker(options.circuitBreakerOptions);

  const mediaService = new MediaService({
    projectRepo,
    writeStore,
    readStore,
    storage,
    eventBus,
    detector,
    circuitBreaker,
    metrics
  });

  const projectService = new ProjectService(
    projectRepo,
    options.hasMediaInProject ?? ((projectId) => writeStore.hasMediaInProject(projectId))
  );
  const requireAuth = createAuthMiddleware(jwt, denylist);

  let wsStatsProvider: (() => Record<string, unknown>) | undefined;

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
  app.use("/api/v1/media", createMediaRoutes(mediaService, requireAuth));
  app.use(
    "/api/v1/system",
    createSystemRoutes(mediaService, requireAuth, () => wsStatsProvider?.() ?? { status: "standalone_http_mode" })
  );

  if (options.extraRouter) {
    app.use(options.extraRouter);
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return {
    app,
    jwt,
    denylist,
    metrics,
    mediaService,
    writeStore,
    readStore,
    eventBus,
    circuitBreaker,
    setWsStatsProvider: (fn) => {
      wsStatsProvider = fn;
    }
  };
}

export function createApp(options: AppOptions = {}): Express {
  return createPlatform(options).app;
}
