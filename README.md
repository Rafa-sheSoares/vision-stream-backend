# VisionStream Backend — Event-Driven Media Processing & Real-Time WSS Platform

A production-oriented, event-driven Node.js/TypeScript backend designed for **asynchronous AI image analysis**, **CQRS persistence**, **secure multi-hub WebSockets (WSS)**, and **full observability**.

> Built as an evolved, standalone portfolio architecture applying Distributed Systems patterns: Clean Architecture, RabbitMQ Event Bus, Dual-Database CQRS (Outbox/Inbox), Redis Pub/Sub Backplane, TLS 1.2+ WSS, Circuit Breakers, and Prometheus/Grafana telemetry.

---

## Architecture Overview

```mermaid
flowchart LR
    Client["Web / Mobile Client"]
    API["Express 5 API\n(Clean Architecture · Zod · Helmet)"]
    RMQ["RabbitMQ\n(Durable Queues + Retry + DLQ)"]
    AI["AI Worker\n(Local YOLOS / ONNX · Circuit Breaker)"]
    WDB[("PostgreSQL Write\nCommands + Outbox")]
    SYNC["CQRS Sync Worker\n(Idempotent Inbox)"]
    RDB[("PostgreSQL Read\nFast Query Projections")]
    S3[("MinIO S3 + Nginx Cache")]
    WSS1["WSS Hub 1 (:3443)"]
    WSS2["WSS Hub 2 (:3444)"]
    Redis[("Redis 7\nPub/Sub Backplane + JWT Denylist")]
    Obs["Winston JSON + Prometheus + Grafana"]

    Client -->|"POST /api/v1/media (202 Accepted)"| API
    API --> S3
    API --> WDB
    API --> RMQ
    RMQ --> AI
    AI --> S3
    AI --> RMQ
    RMQ --> SYNC
    SYNC --> RDB
    RMQ --> WSS1
    Client <-->|"WSS (TLS 1.2+ · JWT RBAC · Anti-CSWSH)"| WSS1
    Client -.->|"Auto Failover (Backoff)"| WSS2
    WSS1 <--> Redis
    WSS2 <--> Redis
    API -.-> Obs
    WSS1 -.-> Obs
```

---

## Core Engineering Highlights

* **Non-Blocking Ingestion:** `POST /api/v1/media` validates binary file signatures (`file-type`), persists to object storage, records Outbox events, and returns `HTTP 202 Accepted` immediately.
* **Event-Driven AI Pipeline:** RabbitMQ decouples ingestion from heavy CPU/ONNX object detection, with exponential backoff retries, Dead Letter Queues (DLQ), and Circuit Breakers.
* **CQRS with Eventual Consistency:** Dedicated `write` and `read` PostgreSQL databases synchronized via an idempotent Inbox worker (`FOR UPDATE SKIP LOCKED` + version control).
* **Hardened Real-Time WebSockets (WSS):**
  * Mandatory `TLS 1.2+` encryption.
  * Signed JWT authentication (`sub`, `role`, `permissions`, `exp`) + Redis token denylist.
  * Origin validation (anti-CSWSH), per-IP DoS connection/handshake rate limiting, `maxPayload`, and heartbeat monitoring.
  * Horizontal scaling across multiple hubs via **Redis Pub/Sub Backplane** with automatic client failover.
* **Contract-First & Observability:** AsyncAPI contract validated in GitHub Actions CI, structured Winston JSON logs (zero credential leakage), and Prometheus `/metrics` telemetry.

---

## Portfolio Evolution Roadmap

- [x] Architecture blueprint, Mermaid diagrams & resilience decision matrix (`docs/architecture.md`)
- [x] GitHub Actions CI workflow (`build`, `test` with `c8`, `validate` AsyncAPI)
- [ ] Clean Architecture API + Projects & Users CRUD (PostgreSQL + Zod)
- [ ] JWT RS256/HS256 Auth + RBAC + Anti-CSWSH Origin Validation
- [ ] RabbitMQ → WSS Hub real-time bridge + Circuit Breaker (`opossum`)
- [ ] Docker Compose with Prometheus + pre-built Grafana dashboard
- [ ] React/Vite live demo frontend (drag-and-drop upload + real-time WSS status)

---

## Author

**Rafaela Soares** — Backend Software Engineer  
GitHub: [github.com/Rafa-sheSoares](https://github.com/Rafa-sheSoares)
