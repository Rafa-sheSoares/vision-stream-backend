# ADR-003: Persistence Strategy (CQRS with Outbox and Idempotent Inbox)

* **Status:** Accepted
* **Purpose:** Keep user status searches fast while guaranteeing database writes and queue messages never go out of sync.

## Context
Writing uploads and AI state changes needs safe SQL transactions. Meanwhile, users and dashboards check image status very often. Also, if the database saves an image and the network drops *before* RabbitMQ receives the event, the job would be stuck forever.

## Decision
Implement **CQRS** with two separate PostgreSQL databases using the `pg` driver:
1. **Write Database (`write_db`):** Saves `media` and an `outbox_events` row in the **same SQL transaction**. A worker publishes pending Outbox events safely.
2. **Read Database (`read_db`):** Stores a flat `media_status` table updated via an **Idempotent Inbox** (`event_id` check + `version` check) so duplicate or late events never break data.

## Why & Consequences
* **Good:** Fast, non-blocking `GET` queries; zero lost events; safe handling of duplicate messages.
* **Trade-off:** Small delay (usually milliseconds) before `read_db` reflects the newest write (eventual consistency).
