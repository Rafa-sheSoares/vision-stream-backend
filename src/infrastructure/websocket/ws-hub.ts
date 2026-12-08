import type { Server as HttpServer, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { Permission, TokenClaims, TokenDenylist } from "../../domain/auth/auth-types.js";
import type { DomainEventEnvelope } from "../../domain/media/media-types.js";
import type { JwtService } from "../auth/jwt-service.js";
import type { MetricsCollector } from "../../shared/observability/metrics.js";

export interface PubSubBackplane {
  publishToUser(userId: string, envelope: DomainEventEnvelope): void;
  broadcastSystem(payload: Record<string, unknown>): void;
  onUserEvent(listener: (userId: string, envelope: DomainEventEnvelope) => void): void;
  onSystemEvent(listener: (payload: Record<string, unknown>) => void): void;
}

export class InMemoryPubSubBackplane implements PubSubBackplane {
  private readonly userListeners: Array<(userId: string, envelope: DomainEventEnvelope) => void> = [];
  private readonly systemListeners: Array<(payload: Record<string, unknown>) => void> = [];

  publishToUser(userId: string, envelope: DomainEventEnvelope): void {
    for (const fn of this.userListeners) fn(userId, envelope);
  }

  broadcastSystem(payload: Record<string, unknown>): void {
    for (const fn of this.systemListeners) fn(payload);
  }

  onUserEvent(listener: (userId: string, envelope: DomainEventEnvelope) => void): void {
    this.userListeners.push(listener);
  }

  onSystemEvent(listener: (payload: Record<string, unknown>) => void): void {
    this.systemListeners.push(listener);
  }
}

export interface WsHubOptions {
  jwt: JwtService;
  denylist: TokenDenylist;
  metrics?: MetricsCollector;
  backplane?: PubSubBackplane;
  allowedOrigins?: string[];
  maxPayloadBytes?: number;
  maxConcurrentPerIp?: number;
  maxHandshakesPerMinutePerIp?: number;
  maxMessagesPerMinutePerSocket?: number;
  heartbeatIntervalMs?: number;
}

interface TrackedSocket {
  ws: WebSocket;
  claims: TokenClaims;
  ip: string;
  isAlive: boolean;
  subscribedProjectId?: string;
  messageTimestamps: number[];
}

function rejectUpgrade(socket: Duplex, statusCode: number, statusText: string, reason: string): void {
  const body = JSON.stringify({ error: { statusCode, reason } });
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
      `Content-Type: application/json\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      `Connection: close\r\n\r\n` +
      body
  );
  socket.destroy();
}

function extractClientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? "unknown";
}

function extractBearerToken(req: IncomingMessage): { token: string | null; subprotocol?: string } {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    return { token: auth.slice("Bearer ".length).trim() };
  }
  const proto = req.headers["sec-websocket-protocol"];
  if (typeof proto === "string") {
    const parts = proto.split(",").map((p) => p.trim());
    if (parts.length === 2 && parts[0].toLowerCase() === "bearer" && parts[1]) {
      return { token: parts[1], subprotocol: "bearer" };
    }
  }
  return { token: null };
}

export function attachHardenedWsHub(server: HttpServer, options: WsHubOptions) {
  const defaultOrigins = [
    "http://localhost:8501",
    "http://127.0.0.1:8501",
    "http://localhost:3000",
    "http://127.0.0.1:3000"
  ];
  const envOrigins = (process.env.WS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = new Set(options.allowedOrigins ?? [...defaultOrigins, ...envOrigins]);

  const maxPayloadBytes = options.maxPayloadBytes ?? 16 * 1024;
  const maxConcurrentPerIp = options.maxConcurrentPerIp ?? 8;
  const maxHandshakesPerMinutePerIp = options.maxHandshakesPerMinutePerIp ?? 30;
  const maxMessagesPerMinutePerSocket = options.maxMessagesPerMinutePerSocket ?? 60;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 25_000;
  const backplane = options.backplane ?? new InMemoryPubSubBackplane();

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
    handleProtocols: (protocols) => (protocols.has("bearer") ? "bearer" : false)
  });

  const activeSockets = new Set<TrackedSocket>();
  const concurrentByIp = new Map<string, number>();
  const handshakeLogByIp = new Map<string, number[]>();

  let totalAccepted = 0;
  let rejectedOriginCount = 0;
  let rejectedAuthCount = 0;
  let rejectedRateLimitCount = 0;
  let rejectedQueryTokenCount = 0;
  let pushedNotificationsCount = 0;

  function syncActiveGauge(): void {
    options.metrics?.activeWsConnectionsGauge.set(activeSockets.size);
  }

  backplane.onUserEvent((userId, envelope) => {
    const frame = JSON.stringify({
      type: "domain_event",
      event: envelope
    });
    for (const client of activeSockets) {
      if (client.claims.sub !== userId) continue;
      if (
        client.subscribedProjectId &&
        typeof envelope.data?.projectId === "string" &&
        envelope.data.projectId !== client.subscribedProjectId
      ) {
        continue;
      }
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(frame);
        pushedNotificationsCount += 1;
      }
    }
  });

  backplane.onSystemEvent((payload) => {
    const frame = JSON.stringify({
      type: "system_announcement",
      data: payload
    });
    for (const client of activeSockets) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(frame);
        pushedNotificationsCount += 1;
      }
    }
  });

  server.on("upgrade", async (req, socket, head) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname !== "/ws") {
        rejectUpgrade(socket, 404, "Not Found", "WebSocket endpoint is /ws.");
        return;
      }

      // ADR-009: Never accept JWT in URL query parameters (prevents log leakage)
      if (url.searchParams.has("token") || url.searchParams.has("jwt")) {
        rejectedQueryTokenCount += 1;
        rejectUpgrade(
          socket,
          400,
          "Bad Request",
          "Tokens in URL query strings are forbidden; send Authorization: Bearer <token>."
        );
        return;
      }

      // Anti-CSWSH: Strict Origin allowlist validation whenever Origin header is sent
      const origin = req.headers.origin;
      if (typeof origin === "string" && !allowedOrigins.has(origin)) {
        rejectedOriginCount += 1;
        rejectUpgrade(socket, 403, "Forbidden", `Origin '${origin}' is not in the WebSocket allowlist.`);
        return;
      }

      // Per-IP DoS protection: sliding-window handshake rate + concurrent connection cap
      const ip = extractClientIp(req);
      const now = Date.now();
      const recentHandshakes = (handshakeLogByIp.get(ip) ?? []).filter((t) => now - t < 60_000);
      if (recentHandshakes.length >= maxHandshakesPerMinutePerIp) {
        rejectedRateLimitCount += 1;
        rejectUpgrade(socket, 429, "Too Many Requests", "WebSocket handshake rate limit exceeded.");
        return;
      }
      recentHandshakes.push(now);
      handshakeLogByIp.set(ip, recentHandshakes);

      const currentConcurrent = concurrentByIp.get(ip) ?? 0;
      if (currentConcurrent >= maxConcurrentPerIp) {
        rejectedRateLimitCount += 1;
        rejectUpgrade(socket, 429, "Too Many Requests", "Too many concurrent WebSocket connections from this IP.");
        return;
      }

      // JWT authentication + Denylist check before upgrading socket
      const { token } = extractBearerToken(req);
      if (!token) {
        rejectedAuthCount += 1;
        rejectUpgrade(socket, 401, "Unauthorized", "Missing Authorization: Bearer <token> header.");
        return;
      }

      let claims: TokenClaims;
      try {
        claims = options.jwt.verify(token);
      } catch {
        rejectedAuthCount += 1;
        rejectUpgrade(socket, 401, "Unauthorized", "Invalid or expired JWT token.");
        return;
      }

      if (await options.denylist.isRevoked(claims.jti)) {
        rejectedAuthCount += 1;
        rejectUpgrade(socket, 401, "Unauthorized", "JWT session token has been revoked.");
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        totalAccepted += 1;
        concurrentByIp.set(ip, (concurrentByIp.get(ip) ?? 0) + 1);

        const tracked: TrackedSocket = {
          ws,
          claims,
          ip,
          isAlive: true,
          messageTimestamps: []
        };
        activeSockets.add(tracked);
        syncActiveGauge();

        ws.send(
          JSON.stringify({
            type: "welcome",
            userId: claims.sub,
            role: claims.role,
            permissions: claims.permissions,
            timestamp: new Date().toISOString()
          })
        );

        ws.on("pong", () => {
          tracked.isAlive = true;
        });

        ws.on("message", (raw) => {
          const msgNow = Date.now();
          tracked.messageTimestamps = tracked.messageTimestamps.filter((t) => msgNow - t < 60_000);
          if (tracked.messageTimestamps.length >= maxMessagesPerMinutePerSocket) {
            ws.close(1008, "Inbound message rate limit exceeded");
            return;
          }
          tracked.messageTimestamps.push(msgNow);

          let parsed: Record<string, unknown>;
          try {
            const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
            parsed = JSON.parse(text) as Record<string, unknown>;
          } catch {
            ws.send(JSON.stringify({ type: "error", code: "INVALID_JSON", message: "Payload must be valid JSON." }));
            return;
          }

          const hasPerm = (perm: Permission) => tracked.claims.permissions.includes(perm);

          if (parsed.action === "ping") {
            ws.send(JSON.stringify({ type: "pong", timestamp: new Date().toISOString() }));
            return;
          }

          if (parsed.action === "subscribe_project") {
            if (!hasPerm("media:read")) {
              ws.send(JSON.stringify({ type: "error", code: "FORBIDDEN", message: "Missing media:read permission." }));
              return;
            }
            tracked.subscribedProjectId =
              typeof parsed.projectId === "string" && parsed.projectId.trim()
                ? parsed.projectId.trim()
                : undefined;
            ws.send(
              JSON.stringify({
                type: "subscribed",
                projectId: tracked.subscribedProjectId ?? "all"
              })
            );
            return;
          }

          if (parsed.action === "admin_broadcast") {
            if (!hasPerm("system:diagnostics")) {
              ws.send(
                JSON.stringify({
                  type: "error",
                  code: "FORBIDDEN",
                  message: `Role '${tracked.claims.role}' lacks 'system:diagnostics' admin permission.`
                })
              );
              return;
            }
            backplane.broadcastSystem({
              from: tracked.claims.email,
              message: String(parsed.message ?? ""),
              timestamp: new Date().toISOString()
            });
            return;
          }

          ws.send(
            JSON.stringify({
              type: "error",
              code: "UNKNOWN_ACTION",
              message: "Supported actions: ping, subscribe_project, admin_broadcast."
            })
          );
        });

        ws.on("close", () => {
          activeSockets.delete(tracked);
          const left = Math.max(0, (concurrentByIp.get(ip) ?? 1) - 1);
          if (left === 0) concurrentByIp.delete(ip);
          else concurrentByIp.set(ip, left);
          syncActiveGauge();
        });
      });
    } catch {
      rejectUpgrade(socket, 500, "Internal Server Error", "Unexpected WebSocket upgrade failure.");
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of activeSockets) {
      if (!client.isAlive) {
        client.ws.terminate();
        activeSockets.delete(client);
        continue;
      }
      client.isAlive = false;
      client.ws.ping();
    }
    syncActiveGauge();
  }, heartbeatIntervalMs);
  heartbeat.unref();

  return {
    backplane,
    notifyUser: (userId: string, envelope: DomainEventEnvelope) => {
      backplane.publishToUser(userId, envelope);
    },
    getStats: () => ({
      endpoint: "/ws",
      activeConnections: activeSockets.size,
      totalAccepted,
      pushedNotificationsCount,
      securityRejections: {
        originBlocked: rejectedOriginCount,
        authFailed: rejectedAuthCount,
        rateLimited: rejectedRateLimitCount,
        queryTokenBlocked: rejectedQueryTokenCount
      },
      limits: {
        maxPayloadBytes,
        maxConcurrentPerIp,
        maxHandshakesPerMinutePerIp,
        maxMessagesPerMinutePerSocket
      }
    }),
    close: () => {
      clearInterval(heartbeat);
      for (const client of activeSockets) {
        client.ws.close(1001, "Server shutting down");
      }
      wss.close();
    }
  };
}
