# ADR-008: Authentication (JWT), RBAC, and WebSocket Security

* **Status:** Accepted
* **Purpose:** Protect HTTP endpoints and long-lived WebSocket tunnels against unauthorized access, hijacking, and flood attacks.

## Context
WebSocket connections stay open for a long time. Passing tokens in URLs (`?token=...`) leaks secrets in proxy logs, skipping `Origin` checks allows Cross-Site WebSocket Hijacking (CSWSH), and unthrottled handshakes enable Denial-of-Service (DoS) attacks.

## Decision
Secure real-time and HTTP communication in layers:
1. **Encryption:** Mandatory **TLS 1.2+** (`wss://`), blocking insecure TLS 1.0/1.1.
2. **Authentication:** Signed **JWT** (`Authorization: Bearer <token>`) verified during the initial HTTP Upgrade handshake (`401` before upgrading) with short expiration (`exp`) + **Redis denylist** for instant revocation.
3. **Authorization (RBAC):** Role claims (`admin`, `analyst`, `viewer`) bound to each socket session to restrict channels and commands.
4. **Abuse Defense:** `Origin` allowlist check (anti-CSWSH), per-IP handshake/connection limits (`429`), `maxPayload`, and ping/pong heartbeats.

## Why & Consequences
* **Good:** Fast stateless validation on frames, strong defense against DoS/CSWSH, and immediate revocation support via Redis.
* **Trade-off:** Browser clients that cannot send custom headers on `window.WebSocket` use short-lived tickets or `HttpOnly` same-origin cookies during handshake.
