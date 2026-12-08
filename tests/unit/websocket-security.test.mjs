import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import WebSocket from "ws";
import { createPlatform } from "../../dist/app.js";
import { attachHardenedWsHub } from "../../dist/infrastructure/websocket/ws-hub.js";
import { DEMO_PROJECTS } from "../../dist/infrastructure/persistence/in-memory-project-repository.js";
import { inspectImageBuffer } from "../../dist/infrastructure/media/binary-image-inspector.js";
import { validateProjectFields } from "../../dist/domain/projects/project.js";
import { CircuitBreaker, CircuitOpenError } from "../../dist/infrastructure/resilience/circuit-breaker.js";

async function startFullServer(wsOverrides = {}) {
  const platform = createPlatform({
    silentLogs: true,
    retryPolicy: { maxAttempts: 2, baseDelayMs: 20, maxDelayMs: 50 }
  });
  const server = createServer(platform.app);
  const wsHub = attachHardenedWsHub(server, {
    jwt: platform.jwt,
    denylist: platform.denylist,
    metrics: platform.metrics,
    allowedOrigins: ["http://localhost:8501"],
    maxConcurrentPerIp: 3,
    maxHandshakesPerMinutePerIp: 15,
    maxMessagesPerMinutePerSocket: 10,
    maxPayloadBytes: 2048,
    ...wsOverrides
  });
  platform.mediaService.setRealtimeNotifier((ownerId, event) => wsHub.notifyUser(ownerId, event));
  platform.setWsStatsProvider(() => wsHub.getStats());

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    platform,
    wsHub,
    httpBase: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    close: async () => {
      wsHub.close();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

async function loginRole(httpBase, email) {
  const res = await fetch(`${httpBase}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "Vision@2026" })
  });
  const body = await res.json();
  return body.token;
}

function expectUpgradeRejection(url, options) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    ws.on("unexpected-response", (_req, res) => {
      ws.terminate();
      resolve(res.statusCode);
    });
    ws.on("open", () => {
      ws.close();
      reject(new Error("Expected WebSocket upgrade rejection, but connection opened"));
    });
    ws.on("error", () => {});
  });
}

function nextJsonFrame(ws) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for WS frame")), 3000);
    ws.once("message", (raw) => {
      clearTimeout(timer);
      resolve(JSON.parse(raw.toString("utf8")));
    });
  });
}

test("WebSocket hardening: blocks query-string tokens (400), evil Origin CSWSH (403), missing/revoked JWT (401) and connection DoS (429)", async () => {
  const srv = await startFullServer({ maxConcurrentPerIp: 2 });
  try {
    const token = await loginRole(srv.httpBase, "analyst@visionstream.dev");

    // 1. Token in URL query parameter -> 400
    const queryStatus = await expectUpgradeRejection(`${srv.wsUrl}?token=${token}`, {});
    assert.equal(queryStatus, 400);

    // 2. Disallowed Origin (CSWSH attack simulation) -> 403
    const evilOriginStatus = await expectUpgradeRejection(srv.wsUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: "https://evil-attacker.example"
      }
    });
    assert.equal(evilOriginStatus, 403);

    // 3. Missing Authorization token -> 401
    const noTokenStatus = await expectUpgradeRejection(srv.wsUrl, {
      headers: { Origin: "http://localhost:8501" }
    });
    assert.equal(noTokenStatus, 401);

    // 4. Revoked token after logout -> 401
    const tempToken = await loginRole(srv.httpBase, "viewer@visionstream.dev");
    await fetch(`${srv.httpBase}/api/v1/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${tempToken}` }
    });
    const revokedStatus = await expectUpgradeRejection(srv.wsUrl, {
      headers: {
        Authorization: `Bearer ${tempToken}`,
        Origin: "http://localhost:8501"
      }
    });
    assert.equal(revokedStatus, 401);

    // 5. Concurrent per-IP DoS limit (maxConcurrentPerIp = 2 -> 3rd socket rejected with 429)
    const ws1 = new WebSocket(srv.wsUrl, {
      headers: { Authorization: `Bearer ${token}`, Origin: "http://localhost:8501" }
    });
    await nextJsonFrame(ws1);

    const ws2 = new WebSocket(srv.wsUrl, {
      headers: { Authorization: `Bearer ${token}`, Origin: "http://localhost:8501" }
    });
    await nextJsonFrame(ws2);

    const dosStatus = await expectUpgradeRejection(srv.wsUrl, {
      headers: { Authorization: `Bearer ${token}`, Origin: "http://localhost:8501" }
    });
    assert.equal(dosStatus, 429);

    ws1.close();
    ws2.close();
  } finally {
    await srv.close();
  }
});

test("WebSocket real-time backplane & RBAC: pushes MediaProcessed frame to owner, supports ping/pong and enforces admin_broadcast RBAC", async () => {
  const srv = await startFullServer();
  try {
    const analystToken = await loginRole(srv.httpBase, "analyst@visionstream.dev");
    const adminToken = await loginRole(srv.httpBase, "admin@visionstream.dev");

    const analystWs = new WebSocket(srv.wsUrl, {
      headers: { Authorization: `Bearer ${analystToken}`, Origin: "http://localhost:8501" }
    });
    const welcome = await nextJsonFrame(analystWs);
    assert.equal(welcome.type, "welcome");
    assert.equal(welcome.role, "analyst");

    // Ping -> Pong
    analystWs.send(JSON.stringify({ action: "ping" }));
    const pong = await nextJsonFrame(analystWs);
    assert.equal(pong.type, "pong");

    // Subscribe to project
    analystWs.send(
      JSON.stringify({ action: "subscribe_project", projectId: DEMO_PROJECTS.analystProject })
    );
    const subAck = await nextJsonFrame(analystWs);
    assert.equal(subAck.type, "subscribed");

    // Analyst attempting admin_broadcast -> FORBIDDEN frame
    analystWs.send(JSON.stringify({ action: "admin_broadcast", message: "Unauthorized notice" }));
    const forbidden = await nextJsonFrame(analystWs);
    assert.equal(forbidden.type, "error");
    assert.equal(forbidden.code, "FORBIDDEN");

    // Upload sample media via REST -> receive real-time MediaProcessed event over WebSocket!
    const eventPromise = nextJsonFrame(analystWs);
    const uploadRes = await fetch(`${srv.httpBase}/api/v1/media/sample`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${analystToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ projectId: DEMO_PROJECTS.analystProject, theme: "retail" })
    });
    assert.equal(uploadRes.status, 202);
    const { mediaId } = await uploadRes.json();

    const pushed = await eventPromise;
    assert.equal(pushed.type, "domain_event");
    assert.equal(pushed.event.eventType, "MediaProcessed");
    assert.equal(pushed.event.data.mediaId, mediaId);

    // Admin connects and broadcasts a system announcement -> analyst receives it via Pub/Sub backplane
    const adminWs = new WebSocket(srv.wsUrl, {
      headers: { Authorization: `Bearer ${adminToken}`, Origin: "http://localhost:8501" }
    });
    await nextJsonFrame(adminWs);

    const announcementPromise = nextJsonFrame(analystWs);
    adminWs.send(JSON.stringify({ action: "admin_broadcast", message: "Maintenance window complete" }));
    const announcement = await announcementPromise;
    assert.equal(announcement.type, "system_announcement");
    assert.equal(announcement.data.message, "Maintenance window complete");

    analystWs.close();
    adminWs.close();
  } finally {
    await srv.close();
  }
});

test("Edge branches: GIF/WebP/JPEG magic bytes, CircuitBreaker HALF_OPEN recovery, media list/original cache and WS subprotocol + rate-limit", async () => {
  // 1. Binary signatures: GIF, WebP VP8X, JPEG SOF0, empty & oversized dimensions
  assert.throws(() => inspectImageBuffer(Buffer.alloc(0)), /EMPTY_FILE|empty/i);

  const gif = Buffer.alloc(14);
  gif.write("GIF89a", 0, "ascii");
  gif.writeUInt16LE(320, 6);
  gif.writeUInt16LE(200, 8);
  assert.equal(inspectImageBuffer(gif).mimeType, "image/gif");

  const webp = Buffer.alloc(32);
  webp.write("RIFF", 0, "ascii");
  webp.write("WEBP", 8, "ascii");
  webp.write("VP8X", 12, "ascii");
  webp.writeUIntLE(399, 24, 3);
  webp.writeUIntLE(299, 27, 3);
  const webpInfo = inspectImageBuffer(webp);
  assert.equal(webpInfo.mimeType, "image/webp");
  assert.equal(webpInfo.width, 400);

  const jpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0xf0, 0x01, 0x40, 0x01, 0x01, 0x11, 0x00
  ]);
  const jpegInfo = inspectImageBuffer(jpeg);
  assert.equal(jpegInfo.mimeType, "image/jpeg");
  assert.equal(jpegInfo.width, 320);
  assert.equal(jpegInfo.height, 240);

  // 2. Project field validator edge cases
  const cleaned = validateProjectFields({
    name: "  Clean Project  ",
    description: null,
    category: "   ",
    requireName: true
  });
  assert.equal(cleaned.name, "Clean Project");
  assert.equal(cleaned.description, null);
  assert.equal(cleaned.category, null);
  assert.throws(() => validateProjectFields({ name: "", requireName: true }));
  assert.throws(() => validateProjectFields({ description: 123, requireName: false }));
  assert.throws(() => validateProjectFields({ category: 123, requireName: false }));

  // 3. CircuitBreaker OPEN fast-fail and HALF_OPEN -> CLOSED transition
  const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 30, halfOpenSuccessThreshold: 1 });
  cb.forceState("OPEN");
  await assert.rejects(() => cb.execute(async () => "nope"), CircuitOpenError);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(cb.getSnapshot().state, "HALF_OPEN");
  const okVal = await cb.execute(async () => "recovered");
  assert.equal(okVal, "recovered");
  assert.equal(cb.getSnapshot().state, "CLOSED");

  // 4. Media list, original asset cache HIT/MISS, and WS bearer subprotocol + invalid/unknown frames + inbound rate limit
  const srv = await startFullServer({ maxMessagesPerMinutePerSocket: 4 });
  try {
    const token = await loginRole(srv.httpBase, "analyst@visionstream.dev");
    const sampleRes = await fetch(`${srv.httpBase}/api/v1/media/sample`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ projectId: DEMO_PROJECTS.analystProject, theme: "traffic" })
    });
    const { mediaId, originalUrl } = await sampleRes.json();

    const listRes = await fetch(
      `${srv.httpBase}/api/v1/media?projectId=${DEMO_PROJECTS.analystProject}`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.ok(listBody.total >= 1);

    const orig1 = await fetch(`${srv.httpBase}${originalUrl}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(orig1.status, 200);
    assert.ok(["HIT", "MISS"].includes(orig1.headers.get("x-cache")));

    const orig2 = await fetch(`${srv.httpBase}${originalUrl}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(orig2.headers.get("x-cache"), "HIT");

    // Connect via Sec-WebSocket-Protocol: bearer, <token>
    const subProtoWs = new WebSocket(srv.wsUrl, ["bearer", token], {
      headers: { Origin: "http://localhost:8501" }
    });
    const welcome = await nextJsonFrame(subProtoWs);
    assert.equal(welcome.type, "welcome");

    subProtoWs.send("not-json");
    const badJson = await nextJsonFrame(subProtoWs);
    assert.equal(badJson.code, "INVALID_JSON");

    subProtoWs.send(JSON.stringify({ action: "does_not_exist" }));
    const unknownAct = await nextJsonFrame(subProtoWs);
    assert.equal(unknownAct.code, "UNKNOWN_ACTION");

    // Exceed maxMessagesPerMinutePerSocket (4) -> closes with 1008
    const closeCodePromise = new Promise((resolve) => subProtoWs.on("close", (code) => resolve(code)));
    subProtoWs.send(JSON.stringify({ action: "ping" }));
    subProtoWs.send(JSON.stringify({ action: "ping" }));
    subProtoWs.send(JSON.stringify({ action: "ping" }));
    const closeCode = await closeCodePromise;
    assert.equal(closeCode, 1008);
    assert.ok(mediaId);
  } finally {
    await srv.close();
  }
});
