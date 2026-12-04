# ADR-004: Repository Structure and Clean Architecture

* **Status:** Accepted
* **Purpose:** Organize folders and code layers so business rules do not depend on frameworks or databases.

## Context
Splitting a small team or portfolio system into 5 separate Git repositories creates version headaches and duplicate TypeScript types. On the other hand, putting all code in one messy folder couples Express routes directly to SQL and RabbitMQ.

## Decision
Use a **modular single repository** organized in **Clean Architecture** layers:
* `src/domain/` — Pure business rules, events, and interfaces (zero external libraries).
* `src/application/` — Commands, Queries, and use-case handlers.
* `src/infrastructure/` — Real adapters (PostgreSQL, RabbitMQ, MinIO, AI, WSS, Redis).
* `src/presentation/` — Express HTTP routes and input validation.

Separate entry points (`server.ts`, `ai-worker.ts`, `sync-worker.ts`, `hub-server.ts`) allow running each service in its own container.

## Why & Consequences
* **Good:** Shared TypeScript contracts, easy unit testing with mocks, and independent container scaling in production.
* **Trade-off:** Requires discipline so `domain/` never imports code from `infrastructure/`.
