# Services and Domains

Even inside one repository, VisionStream separates responsibilities into **clear domains** and **independent runtime processes**. This gives us the benefits of microservices without making local development complicated.

---

## 1. Core Domains

| Domain | Responsibility | Key Rules |
| :--- | :--- | :--- |
| **Projects & Identity** | Organizes user workspaces and checks permissions. | Each project belongs to one `ownerId`; names are unique per user; JWT roles (`admin`, `analyst`, `viewer`) control actions. |
| **Media Ingestion** | Validates and stores uploaded images. | Max 10 MiB; checks real binary file headers; saves original file to S3 storage. |
| **Vision Analysis (AI)** | Detects objects inside images. | Runs local YOLOS model; enforces max pixel safety limit; creates SVG + JSON output. |
| **Status Projections (CQRS)** | Keeps a fast, read-only view of media status. | Deduplicates events via Inbox; ignores older event versions. |
| **Real-Time Delivery (WSS)** | Pushes live updates to connected users. | Requires TLS 1.2+ and valid JWT; syncs across hubs using Redis Pub/Sub. |

---

## 2. Independent Runtime Processes

All processes share the same TypeScript codebase (`src/`), so types never get out of sync, while running as separate containers in production:

1. **`api-server`:** Handles HTTP REST requests (`POST /media`, `GET /media/:id`, `/projects`, `/health`, `/metrics`).
2. **`ai-worker`:** Listens to RabbitMQ, runs CPU object detection, and publishes results. Can be scaled independently if uploads grow.
3. **`sync-worker`:** Publishes pending Outbox events and updates the PostgreSQL Read Database.
4. **`wss-hub` (`hub-1`, `hub-2`):** Maintains persistent WebSocket connections and broadcasts updates via Redis.
