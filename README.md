# VisionStream — Full-Stack Event-Driven Media Processing Platform

**VisionStream** is an event-driven media processing backend and interactive Streamlit control plane built with **Clean Architecture**, **CQRS (Dual Write/Read Stores)**, **Transactional Outbox & Idempotent Inbox**, **Resilient AI Vision Worker (Annotated SVG overlays)**, **Hardened WebSockets (`/ws`)**, and **Prometheus/Winston Observability**.

---

## 1. Key Capabilities Implemented

- **Security, Auth & RBAC (`src/infrastructure/auth`, `src/presentation/http`):**
  - Stateless `HS256` JWT authentication (`sub`, `role`, `permissions`, `jti`, `exp`) + `scrypt` password hashing.
  - Immediate session revocation via `TokenDenylist` (`POST /api/v1/auth/logout`).
  - Role-Based Access Control (`admin`, `analyst`, `viewer`) and strict owner isolation on projects and media.
- **Safe Binary Media Ingestion & Edge Cache (`src/infrastructure/media`, `src/infrastructure/storage`):**
  - Multipart upload (`POST /api/v1/media`) inspecting real binary magic bytes for **PNG, JPEG, WebP, and GIF** (up to 10 MiB and 16 megapixels), rejecting spoofed files with `HTTP 415`.
  - Edge cache layer serving original images and annotated SVGs with `X-Cache: HIT | MISS` headers.
- **CQRS, Outbox/Inbox & Fault Tolerance (`src/infrastructure/persistence`, `src/infrastructure/messaging`):**
  - Atomic write model + **Transactional Outbox** (`MediaUploaded`, `MediaStateChanged`) and **Idempotent Read Model Inbox** (`projection_inbox` + version guard).
  - Exponential backoff retries, **Dead Letter Queue (DLQ)** routing, and **Circuit Breaker** (`CLOSED` -> `OPEN` -> `HALF_OPEN` -> `CLOSED`).
  - AI Vision Worker (`Xenova/yolos-tiny@q8` pipeline) generating crisp **Annotated SVG** bounding-box overlays directly over uploaded photos.
- **Hardened Real-Time WebSockets (`src/infrastructure/websocket/ws-hub.ts`, `asyncapi.yaml`):**
  - Rejects URL query-string tokens (`HTTP 400`), validates `Origin` allowlist against CSWSH (`HTTP 403`), enforces JWT + Denylist on upgrade (`HTTP 401`), limits per-IP concurrent sockets/handshakes (`HTTP 429`), caps inbound message rate/payload size, and broadcasts real-time `MediaProcessed` / `ProcessingError` frames via a Pub/Sub backplane.
- **Interactive Streamlit 1.68 Control Plane (`frontend/app.py`):**
  - Dual light/dark BI theme, 1-click RBAC role switcher (`Admin`, `Analyst`, `Viewer`), drag-and-drop binary image upload + 1-click sample scene generator, side-by-side Original vs Annotated SVG viewer, Chaos/Resilience fault simulator, interactive WebSocket security tester, and live CQRS + Prometheus `/metrics` explorer.

---

## 2. Quick Start

### Option A — Run Everything in One Command (Docker Compose)

```bash
docker compose up --build
```

Once the containers are healthy:
- **Streamlit Control Plane:** `http://localhost:8501`
- **Backend REST API & Health:** `http://localhost:3000/health`
- **Prometheus Metrics:** `http://localhost:3000/metrics`
- **Hardened WebSocket Endpoint:** `ws://localhost:3000/ws`

To stop the stack:
```bash
docker compose down
```

### Option B — Run Locally Without Docker

#### Prerequisites
- **Node.js** `>= 20`
- **Python** `>= 3.11`

#### Step 1 — Start the Backend API & WebSocket Server (Port `3000`)

```bash
npm install
npm run build
npm start
```

Verify health and tests:
```bash
npm run test:coverage
```

### Step 2 — Start the Streamlit Frontend (Port `8501`)

Create/activate the virtual environment and launch Streamlit:

```bash
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\pip install -r frontend/requirements.txt
.\.venv\Scripts\streamlit run frontend/app.py
```

Open `http://localhost:8501` in your browser. Seeded demo accounts (password `Vision@2026`, also available as 1-click buttons in the sidebar):
- `admin@visionstream.dev` (`admin`)
- `analyst@visionstream.dev` (`analyst`)
- `viewer@visionstream.dev` (`viewer` — read-only RBAC)

---

## 3. Architecture & Documentation Index

### Planning & Requirements
- [Use Cases](docs/planning/use-cases.md)
- [Functional Requirements](docs/planning/functional-requirements.md)
- [Non-Functional Requirements (SLOs, Limits, Security)](docs/planning/non-functional-requirements.md)

### Architecture Views
- [C4 Architecture Diagrams (Context, Container, Component)](docs/architecture/c4-diagrams.md)
- [Synchronous vs Asynchronous Communication](docs/architecture/communication-sync-vs-async.md)
- [Services, Domains & Clean Architecture Layers](docs/architecture/services-and-domains.md)
- [Data Model, ER Diagram & CQRS Dual-DB Strategy](docs/architecture/data-model-er-and-cqrs.md)
- [Resilience, Fault Tolerance & Observability](docs/architecture/resilience-and-observability.md)
- [AsyncAPI 2.6 Real-Time Contract](asyncapi.yaml)

### Architecture Decision Records (ADRs)
- [ADR Index](docs/architecture/adr/README.md) (`ADR-001` through `ADR-009`)
