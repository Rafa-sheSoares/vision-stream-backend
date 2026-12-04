# VisionStream Backend

**A simple, fast, and safe backend to analyze images with AI in the background.**

---

## 1. What Problem Does This Project Solve?

Imagine a user uploads a large photo to detect objects (like people, cars, or safety items).  
Running Artificial Intelligence (AI) on an image takes a few seconds of heavy work.

If a normal server tries to do everything in one step, **the user's screen freezes**. If 50 users send photos at the same time, the server can crash or time out.

**VisionStream solves this by splitting fast work from slow work:**
1. **Fast step (under 100ms):** Our API checks the file, saves it safely, puts a task in a queue, and replies right away: *"We got your image! Here is your tracking ID."* (`HTTP 202 Accepted`).
2. **Background step:** A separate AI worker picks the task from the queue and finds the objects at its own pace.
3. **Live update:** As soon as the AI finishes, our WebSocket hub sends a live message to the user, and a fast cache (CDN) delivers the final image.

---

## 2. How the System Works (Step by Step)

```mermaid
flowchart LR
    User["User / Web App"]
    API["Backend API\n(Node.js + Express)"]
    S3[("MinIO Storage\n+ Nginx Cache")]
    Queue["RabbitMQ\n(Task Queue)"]
    AI["AI Worker\n(Local Object Detection)"]
    WriteDB[("PostgreSQL Write\n(Save Changes)")]
    ReadDB[("PostgreSQL Read\n(Fast Search)")]
    WSS["WebSocket Hubs\n(3443 / 3444)"]
    Redis[("Redis\n(Sync Hubs)")]

    User -->|"1. Send image"| API
    API -->|"2. Reply 202 + ID"| User
    API --> S3
    API --> WriteDB
    API -->|"3. Add job"| Queue
    Queue -->|"4. Process image"| AI
    AI --> S3
    AI --> Queue
    Queue --> ReadDB
    Queue --> WSS
    WSS <--> Redis
    WSS -->|"5. Live update"| User
    S3 -->|"6. Fast download"| User
```

---

## 3. Documentation Map

All project documents are written in clear, simple English and organized in `docs/`:

### Planning (`docs/planning/`)
* [Use Cases](docs/planning/use-cases.md) — What a user can do in the system.
* [Functional Requirements](docs/planning/functional-requirements.md) — Rules and features the system delivers.
* [Non-Functional Requirements](docs/planning/non-functional-requirements.md) — Speed, safety, and reliability goals.

### Architecture (`docs/architecture/`)
* [C4 Diagrams](docs/architecture/c4-diagrams.md) — Big-picture to code-level visual maps.
* [Sync vs. Async Communication](docs/architecture/communication-sync-vs-async.md) — When we wait and when we use queues or WebSockets.
* [Services & Domains](docs/architecture/services-and-domains.md) — Modules and Clean Architecture folders.
* [Data Model (ER & CQRS)](docs/architecture/data-model-er-and-cqrs.md) — Tables and why we split Write and Read databases.
* [Resilience & Observability](docs/architecture/resilience-and-observability.md) — How the system recovers from errors and tracks health (Winston, Prometheus, Grafana).

### Architecture Decision Records (`docs/architecture/adr/`)
Short documents explaining **why** we chose each technical solution:
* [ADR-001: Message Broker (RabbitMQ & Redis)](docs/architecture/adr/ADR-001-message-broker.md)
* [ADR-002: Initial Scope & System Boundaries](docs/architecture/adr/ADR-002-initial-scope-and-boundaries.md)
* [ADR-003: Persistence Strategy (CQRS + Outbox/Inbox)](docs/architecture/adr/ADR-003-persistence-strategy-cqrs.md)
* [ADR-004: Repository Structure & Clean Architecture](docs/architecture/adr/ADR-004-repository-and-clean-architecture.md)
* [ADR-005: Testing & CI/CD Strategy](docs/architecture/adr/ADR-005-testing-and-ci-strategy.md)
* [ADR-006: Language (TypeScript) & Local AI](docs/architecture/adr/ADR-006-language-and-local-ai.md)
* [ADR-007: Object Storage & CDN Caching](docs/architecture/adr/ADR-007-storage-and-cdn-caching.md)
* [ADR-008: Authentication, RBAC & WebSocket Security](docs/architecture/adr/ADR-008-authentication-rbac-and-wss-security.md)
* [ADR-009: Shared Contracts (AsyncAPI) & Observability](docs/architecture/adr/ADR-009-contracts-and-observability.md)

---

## 4. Planned Folder Structure (`src/`)

```text
vision-stream-backend/
├── docs/                  # Planning, Architecture, Diagrams, and ADRs
├── src/
│   ├── presentation/      # HTTP routes, input validation, security headers
│   ├── application/       # Use cases (Commands and Queries)
│   ├── domain/            # Core business rules and interfaces (no external libs)
│   ├── infrastructure/    # PostgreSQL, RabbitMQ, MinIO, AI, WSS, Redis
│   └── shared/            # Structured logs (Winston) and metrics (Prometheus)
└── tests/                 # Unit, integration, and end-to-end tests
```

---

## Author

**Rafaela Soares** — Backend Software Engineer  
GitHub: [github.com/Rafa-sheSoares](https://github.com/Rafa-sheSoares)
