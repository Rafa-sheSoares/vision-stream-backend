import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../../dist/app.js";

async function startTestServer(options = {}) {
  const app = createApp({ silentLogs: true, ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("Auth JWT flow: register, login, /me, invalid token and logout revocation denylist", async () => {
  const srv = await startTestServer();
  try {
    const regRes = await fetch(`${srv.baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Alice Dev",
        email: "alice@visionstream.dev",
        password: "Password@123",
        role: "analyst"
      })
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.ok(regBody.token);
    assert.equal(regBody.user.role, "analyst");

    const dupRes = await fetch(`${srv.baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Alice Duplicate",
        email: "alice@visionstream.dev",
        password: "Password@123"
      })
    });
    assert.equal(dupRes.status, 409);

    const badLogin = await fetch(`${srv.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@visionstream.dev", password: "wrong" })
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${srv.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@visionstream.dev", password: "Password@123" })
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    const meRes = await fetch(`${srv.baseUrl}/api/v1/auth/me`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(meRes.status, 200);
    const me = await meRes.json();
    assert.equal(me.email, "alice@visionstream.dev");

    const logoutRes = await fetch(`${srv.baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(logoutRes.status, 200);

    const revokedRes = await fetch(`${srv.baseUrl}/api/v1/auth/me`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(revokedRes.status, 401);
    const revokedErr = await revokedRes.json();
    assert.equal(revokedErr.error.code, "TOKEN_REVOKED");
  } finally {
    await srv.close();
  }
});

test("RBAC & Projects CRUD: viewer read-only, owner isolation, duplicate guard and non-empty delete guard", async () => {
  const nonEmptyProjects = new Set();
  const srv = await startTestServer({
    hasMediaInProject: async (projectId) => nonEmptyProjects.has(projectId)
  });
  try {
    const viewerLogin = await fetch(`${srv.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "viewer@visionstream.dev", password: "Vision@2026" })
    });
    const { token: viewerToken } = await viewerLogin.json();

    const viewerList = await fetch(`${srv.baseUrl}/api/v1/projects`, {
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    assert.equal(viewerList.status, 200);

    const viewerCreate = await fetch(`${srv.baseUrl}/api/v1/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${viewerToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ name: "Forbidden Project" })
    });
    assert.equal(viewerCreate.status, 403);

    const analystLogin = await fetch(`${srv.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "analyst@visionstream.dev", password: "Vision@2026" })
    });
    const { token: analystToken } = await analystLogin.json();

    const createRes = await fetch(`${srv.baseUrl}/api/v1/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${analystToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        name: "Warehouse Safety Cam",
        description: "PPE helmet detection",
        category: "Industrial"
      })
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.headers.get("location")?.startsWith("/api/v1/projects/"));
    const created = await createRes.json();

    const conflictRes = await fetch(`${srv.baseUrl}/api/v1/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${analystToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ name: "warehouse safety cam" })
    });
    assert.equal(conflictRes.status, 409);

    const viewerCrossAccess = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      headers: { authorization: `Bearer ${viewerToken}` }
    });
    assert.equal(viewerCrossAccess.status, 404);

    const patchRes = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${analystToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ category: "Logistics" })
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.category, "Logistics");

    nonEmptyProjects.add(created.id);
    const blockedDelete = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${analystToken}` }
    });
    assert.equal(blockedDelete.status, 409);

    nonEmptyProjects.delete(created.id);
    const okDelete = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${analystToken}` }
    });
    assert.equal(okDelete.status, 204);
  } finally {
    await srv.close();
  }
});
