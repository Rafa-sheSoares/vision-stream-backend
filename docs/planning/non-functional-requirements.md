# Non-Functional Requirements

Non-functional requirements explain **how well** the system works: speed, safety, stability, and code quality.

---

| ID | Category | Requirement (Simple Explanation) | Target / Metric |
| :--- | :--- | :--- | :--- |
| **NFR-01** | **Performance** | Upload requests must reply fast without waiting for AI inference. | `HTTP 202` in **< 250 ms** (local network). |
| **NFR-02** | **Performance** | Status lookups must read from an optimized projection database, never locking write tables. | `GET /media/:id` in **< 100 ms**. |
| **NFR-03** | **Scalability** | Real-time connections must work across two or more WebSocket hubs at the same time. | Horizontal scale via **Redis Pub/Sub**. |
| **NFR-04** | **Resilience** | If one WebSocket hub stops, clients must reconnect automatically to a healthy hub. | Auto-failover in **< 3 seconds** with exponential backoff. |
| **NFR-05** | **Reliability** | Duplicate queue messages must never corrupt or overwrite newer database states. | **Idempotent Inbox** + version check. |
| **NFR-06** | **Security** | WebSocket traffic must be encrypted, authenticated, and protected against floods. | **TLS 1.2+**, **JWT RBAC**, Origin check, and IP rate limits. |
| **NFR-07** | **Privacy** | Logs must never print passwords, JWT tokens, headers, or private user payloads. | Structured JSON logs (**Winston**) with safe fields only. |
| **NFR-08** | **Observability** | System health (CPU, memory, event loop lag, HTTP latency) must be visible in real time. | **Prometheus** `/metrics` + **Grafana**. |
| **NFR-09** | **Quality** | Automated tests and contract checks must run on every Pull Request. | **> 70%** line coverage (`c8`) + valid `asyncapi.yaml`. |
