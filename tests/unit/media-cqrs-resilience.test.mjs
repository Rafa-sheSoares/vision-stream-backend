import test from "node:test";
import assert from "node:assert/strict";
import { createPlatform } from "../../dist/app.js";
import { createSamplePngBuffer } from "../../dist/infrastructure/media/sample-png.js";
import { DEMO_PROJECTS } from "../../dist/infrastructure/persistence/in-memory-project-repository.js";

function buildMultipartBody({ projectId, fileName, contentType, fileBuffer }) {
  const boundary = "----VisionStreamBoundary987654";
  const prefix = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="projectId"\r\n\r\n` +
      `${projectId}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
    "utf8"
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    contentTypeHeader: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([prefix, fileBuffer, suffix])
  };
}

async function startPlatformServer(options = {}) {
  const platform = createPlatform({
    silentLogs: true,
    retryPolicy: { maxAttempts: 3, baseDelayMs: 25, maxDelayMs: 80 },
    circuitBreakerOptions: { failureThreshold: 3, resetTimeoutMs: 120, halfOpenSuccessThreshold: 1 },
    ...options
  });
  const server = await new Promise((resolve) => {
    const s = platform.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  return {
    ...platform,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function loginAnalyst(baseUrl) {
  const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "analyst@visionstream.dev", password: "Vision@2026" })
  });
  const data = await res.json();
  return data.token;
}

async function waitForStatus(baseUrl, token, mediaId, expectedStatus, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${baseUrl}/api/v1/media/${mediaId}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    if (res.status === 200) {
      const body = await res.json();
      if (body.status === expectedStatus) return body;
    }
    await new Promise((r) => setTimeout(r, 45));
  }
  throw new Error(`Timed out waiting for media ${mediaId} to reach status ${expectedStatus}`);
}

test("Binary inspection rejects spoofed non-image files (415) and accepts real PNG with CQRS + Annotated SVG + Edge Cache HIT/MISS", async () => {
  const srv = await startPlatformServer();
  try {
    const token = await loginAnalyst(srv.baseUrl);

    // 1. Spoofed file (.png extension with executable/script bytes) -> 415
    const fakeUpload = buildMultipartBody({
      projectId: DEMO_PROJECTS.analystProject,
      fileName: "malware-disguised.png",
      contentType: "image/png",
      fileBuffer: Buffer.from("MZ-fake-executable-not-a-real-image")
    });
    const badRes = await fetch(`${srv.baseUrl}/api/v1/media`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": fakeUpload.contentTypeHeader
      },
      body: fakeUpload.body
    });
    assert.equal(badRes.status, 415);

    // 2. Valid binary PNG upload -> 202 Accepted
    const realPng = createSamplePngBuffer(360, 240, "retail");
    const validUpload = buildMultipartBody({
      projectId: DEMO_PROJECTS.analystProject,
      fileName: "retail-person-backpack.png",
      contentType: "image/png",
      fileBuffer: realPng
    });
    const okRes = await fetch(`${srv.baseUrl}/api/v1/media`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": validUpload.contentTypeHeader
      },
      body: validUpload.body
    });
    assert.equal(okRes.status, 202);
    const accepted = await okRes.json();
    assert.equal(accepted.status, "UPLOADED");
    assert.equal(accepted.width, 360);
    assert.equal(accepted.height, 240);

    // 3. Poll CQRS read projection until PROCESSED
    const processed = await waitForStatus(srv.baseUrl, token, accepted.mediaId, "PROCESSED");
    assert.ok(processed.detections.length >= 2);
    assert.equal(processed.modelUsed, "Xenova/yolos-tiny@q8");
    assert.ok(processed.svgUrl.endsWith("/svg"));

    // 4. Verify Edge Cache MISS then HIT on Annotated SVG
    const svgMiss = await fetch(`${srv.baseUrl}${processed.svgUrl}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(svgMiss.status, 200);
    assert.equal(svgMiss.headers.get("x-cache"), "MISS");
    const svgText = await svgMiss.text();
    assert.ok(svgText.includes("<svg"));
    assert.ok(svgText.includes("data:image/png;base64,"));

    const svgHit = await fetch(`${srv.baseUrl}${processed.svgUrl}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(svgHit.status, 200);
    assert.equal(svgHit.headers.get("x-cache"), "HIT");

    // 5. Deleting project that now contains media is blocked with 409
    const delProject = await fetch(
      `${srv.baseUrl}/api/v1/projects/${DEMO_PROJECTS.analystProject}`,
      {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` }
      }
    );
    assert.equal(delProject.status, 409);

    // 6. Verify CQRS idempotent projection_inbox ignores duplicate & stale events
    const dupApplied = await srv.readStore.applyStateChangedEvent({
      eventId: "dup-event-1",
      eventType: "MediaStateChanged",
      correlationId: "corr-1",
      timestamp: new Date().toISOString(),
      data: { ...processed, version: processed.version }
    });
    assert.equal(dupApplied, false); // stale version <= current.version

    const firstIdem = await srv.readStore.applyStateChangedEvent({
      eventId: "dup-event-1",
      eventType: "MediaStateChanged",
      correlationId: "corr-1",
      timestamp: new Date().toISOString(),
      data: { ...processed, version: processed.version + 5 }
    });
    assert.equal(firstIdem, false); // already seen eventId in projection_inbox!
    assert.equal(srv.readStore.getStats().duplicateEventsIgnored, 1);
    assert.equal(srv.readStore.getStats().staleVersionsIgnored, 1);
  } finally {
    await srv.close();
  }
});

test("Resilience: transient AI failure recovers via exponential backoff retry, while persistent failure trips Circuit Breaker & DLQ", async () => {
  const srv = await startPlatformServer();
  try {
    const token = await loginAnalyst(srv.baseUrl);

    // 1. Inject 1 transient failure (maxAttempts=3 -> attempt 1 fails, attempt 2 succeeds!)
    await fetch(`${srv.baseUrl}/api/v1/system/fault-simulation`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ simulatedFailures: 1 })
    });

    const sampleRes = await fetch(`${srv.baseUrl}/api/v1/media/sample`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ projectId: DEMO_PROJECTS.analystProject, theme: "traffic" })
    });
    assert.equal(sampleRes.status, 202);
    const { mediaId: recoveredId } = await sampleRes.json();

    const recovered = await waitForStatus(srv.baseUrl, token, recoveredId, "PROCESSED");
    assert.equal(recovered.status, "PROCESSED");

    // 2. Inject 4 persistent failures -> exhausts 3 attempts -> opens Circuit Breaker & moves to DLQ + status ERROR
    await fetch(`${srv.baseUrl}/api/v1/system/fault-simulation`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ simulatedFailures: 4 })
    });

    const failSample = await fetch(`${srv.baseUrl}/api/v1/media/sample`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ projectId: DEMO_PROJECTS.analystProject, theme: "retail" })
    });
    const { mediaId: failedId } = await failSample.json();

    const errored = await waitForStatus(srv.baseUrl, token, failedId, "ERROR");
    assert.equal(errored.status, "ERROR");
    assert.ok(errored.errorMessage);

    const diagRes = await fetch(`${srv.baseUrl}/api/v1/system/diagnostics`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(diagRes.status, 200);
    const diag = await diagRes.json();
    assert.ok(diag.eventBus.retriedCount >= 3);
    assert.equal(diag.eventBus.dlqCount, 1);
    assert.equal(diag.circuitBreaker.state, "OPEN");

    // 3. Reset circuit & reprocess failed media -> transitions ERROR -> PROCESSED!
    await fetch(`${srv.baseUrl}/api/v1/system/fault-simulation`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ simulatedFailures: 0, circuitState: "CLOSED" })
    });

    const reprocRes = await fetch(`${srv.baseUrl}/api/v1/media/${failedId}/reprocess`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(reprocRes.status, 202);

    const healed = await waitForStatus(srv.baseUrl, token, failedId, "PROCESSED");
    assert.equal(healed.status, "PROCESSED");
  } finally {
    await srv.close();
  }
});
