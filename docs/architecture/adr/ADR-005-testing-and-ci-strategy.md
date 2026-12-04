# ADR-005: Testing and CI/CD Strategy

* **Status:** Accepted
* **Purpose:** Catch bugs and broken contracts automatically on every Pull Request with minimal external dependencies.

## Context
Distributed backends break easily when message formats change or error paths (corrupted images, dropped sockets, duplicate events) are not tested. Heavy test frameworks can also slow down builds.

## Decision
Use **Node.js built-in test runner (`node --test`)** paired with **`c8`** for code coverage, organized in three levels:
1. **Unit tests:** Domain rules, DoS rate limiters, WSS monitor, and handlers (fast, no Docker needed).
2. **Integration tests:** RabbitMQ publishing, CQRS Outbox/Inbox sync, and MinIO/Nginx cache.
3. **End-to-End tests:** Full upload → AI detection → result/error/redelivery flow.

GitHub Actions CI runs **Build**, **Test + Coverage (> 70%)**, and **AsyncAPI Contract Validation** automatically.

## Why & Consequences
* **Good:** Fast, native test execution, reproducible coverage reports, and automatic contract protection.
* **Trade-off:** Integration tests require Docker containers when run locally or in full CI pipelines.
