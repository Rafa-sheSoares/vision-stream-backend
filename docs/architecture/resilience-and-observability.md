# Resilience and Observability

A reliable distributed system expects failures (network drops, slow AI workers, hub restarts) and handles them gracefully while giving engineers clear visibility.

---

## 1. Fault Tolerance Matrix

We choose the protection strategy based on **how critical the module is** and **how much delay the user can tolerate**:

| Module | Criticality | Delay Tolerance | Chosen Mechanism | Simple Explanation |
| :--- | :---: | :---: | :--- | :--- |
| **Media Upload & Outbox** | High | Medium | **Retries + Outbox** | We never lose an upload. If RabbitMQ blinks, the Outbox retries automatically (`1s → 2s → 4s`). |
| **WebSocket Hubs (WSS)** | High | Very Low | **Multi-Hub + Auto Failover** | Two hubs (`3443`, `3444`) share events via Redis. If Hub 1 drops (`code 1006`), the client reconnects to Hub 2 in ~1–2s. |
| **AI Worker (YOLOS)** | Medium | High | **Circuit Breaker + DLQ** | If the AI model fails repeatedly, the Circuit Breaker opens to protect CPU/memory, and bad jobs go to a Dead Letter Queue (DLQ). |
| **Status Read API** | Medium | Low | **Graceful Degradation** | If `read_db` is briefly slow, the API returns cached status or a clean `503` without crashing. |

---

## 2. Three Pillars of Observability

1. **Structured Logs (Winston):**
   * Every log line is clean JSON (`timestamp`, `level`, `component`, `correlationId` / `connectionId`).
   * **Strict Privacy Rule:** Logs never contain JWT tokens, passwords, raw headers, client IPs, or file contents.
2. **Real-Time Metrics (Prometheus + Grafana):**
   * Exposed at `GET /metrics` via `prom-client`.
   * Tracks Node.js CPU usage, RAM (`resident_memory_bytes`), **Event Loop lag** (shows if Node is overloaded), active WSS connections, and HTTP latency/error rates.
   * Grafana reads Prometheus to draw live charts and alerts.
3. **Correlation Tracing:**
   * Each upload creates a `correlationId` passed through HTTP → Outbox → RabbitMQ → AI Worker → WSS notification, so one image journey can be traced end to end.
