import test from "node:test";
import assert from "node:assert/strict";
import { Router } from "express";
import { createApp } from "../../dist/app.js";
import { AppError } from "../../dist/domain/errors/app-error.js";
import { createLogger, sanitizeMetadata } from "../../dist/shared/observability/logger.js";

async function withServer(appOptions, fn) {
  const app = createApp({ silentLogs: true, ...appOptions });
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("GET /health returns 200 OK with security and correlation headers", async () => {
  await withServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.ok(res.headers.get("x-correlation-id"));

    const body = await res.json();
    assert.deepEqual(body, { status: "ok", service: "vision-stream-backend" });
  });
});

test("Correlation middleware preserves valid incoming x-correlation-id", async () => {
  await withServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { "x-correlation-id": "trace-abc-123" }
    });
    assert.equal(res.headers.get("x-correlation-id"), "trace-abc-123");
  });
});

test("GET /metrics exposes Prometheus runtime and HTTP metrics", async () => {
  await withServer({}, async (baseUrl) => {
    await fetch(`${baseUrl}/health`);
    const res = await fetch(`${baseUrl}/metrics`);
    assert.equal(res.status, 200);
    const text = await res.text();

    assert.match(text, /visionstream_process_resident_memory_bytes/);
    assert.match(text, /visionstream_nodejs_eventloop_lag_seconds/);
    assert.match(text, /visionstream_http_requests_total\{method="GET",route="\/health",status_code="200"\}/);
  });
});

test("Unknown routes return 404 structured JSON error", async () => {
  await withServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/does-not-exist`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error.code, "ROUTE_NOT_FOUND");
  });
});

test("Error handler formats AppError, invalid JSON, and unexpected errors safely", async () => {
  const extraRouter = Router();
  extraRouter.post("/echo", (req, res) => res.json(req.body));
  extraRouter.get("/domain-error", () => {
    throw new AppError(409, "CONFLICT_TEST", "Duplicate item", { field: "name" });
  });
  extraRouter.get("/crash", () => {
    throw new Error("Sensitive internal database detail");
  });

  await withServer({ extraRouter }, async (baseUrl) => {
    const badJson = await fetch(`${baseUrl}/echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{ broken json"
    });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error.code, "INVALID_JSON");

    const domainErr = await fetch(`${baseUrl}/domain-error`);
    assert.equal(domainErr.status, 409);
    const domainBody = await domainErr.json();
    assert.equal(domainBody.error.code, "CONFLICT_TEST");
    assert.deepEqual(domainBody.error.details, { field: "name" });

    const crashErr = await fetch(`${baseUrl}/crash`);
    assert.equal(crashErr.status, 500);
    const crashBody = await crashErr.json();
    assert.equal(crashBody.error.code, "INTERNAL_ERROR");
    assert.doesNotMatch(JSON.stringify(crashBody), /Sensitive internal/);
  });
});

test("Logger sanitizes sensitive keys recursively without leaking secrets", () => {
  const cleaned = sanitizeMetadata({
    userId: "u-1",
    password: "my-secret-password",
    nested: {
      authorization: "Bearer eyJ...",
      safeField: "visible",
      items: [{ token: "abc", label: "ok" }]
    }
  });

  assert.deepEqual(cleaned, {
    userId: "u-1",
    password: "[REDACTED]",
    nested: {
      authorization: "[REDACTED]",
      safeField: "visible",
      items: [{ token: "[REDACTED]", label: "ok" }]
    }
  });

  const logger = createLogger("test-logger", true);
  logger.info("Test message", { token: "secret-123", safe: true });
});
