# ADR-009: Shared Contracts (AsyncAPI & REST) and Observability

* **Status:** Accepted
* **Purpose:** Prevent integration bugs through automated contract checks and give clear production visibility without leaking private data.

## Context
In event-driven systems, if a producer renames a field in a JSON event, consumers silently break at runtime. And when something fails across 5 containers, plain `console.log` text makes finding the root cause very slow.

## Decision
1. **Contract-First Governance:** Document WebSocket channels, security schemes, and event payloads in **`asyncapi.yaml`**, validated automatically in CI (`@asyncapi/cli validate`), alongside Zod-validated REST contracts.
2. **Safe Observability:**
   * **Winston** emits structured JSON logs correlated by `correlationId` and `connectionId`, strictly excluding tokens, passwords, IPs, and raw payloads.
   * **Prometheus (`prom-client`)** exposes CPU, RAM, Event Loop lag, and HTTP/WSS counters at `GET /metrics` for **Grafana** dashboards.

## Why & Consequences
* **Good:** Contract mistakes fail fast in CI before deploy, and engineers can diagnose bottlenecks or drops in seconds while respecting user privacy.
* **Trade-off:** Any change to public events requires updating `asyncapi.yaml` in the same Pull Request.
