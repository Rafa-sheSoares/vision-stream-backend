# VisionStream — Architecture & Resilience Blueprint

## 1. Secure WebSocket Handshake Flow

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant TLS as HTTPS / TLS 1.2+
    participant WSS as WSS Gateway
    participant DoS as Rate Limiter (IP)
    participant Auth as JWT + RBAC + Redis Denylist

    C->>TLS: GET /ws (Upgrade + Origin + Authorization: Bearer JWT)
    TLS->>WSS: Encrypted Upgrade Request
    WSS->>WSS: Validate Path & Origin (Anti-CSWSH)
    WSS->>DoS: Check handshake & active connection limits
    WSS->>Auth: Verify JWT signature, exp, role & Redis denylist
    alt Rejected
        WSS-->>C: HTTP 401 / 403 / 429 (Socket closed)
    else Authorized
        WSS-->>C: HTTP 101 Switching Protocols (Session bound to userId & role)
    end
```

---

## 2. Fault Tolerance Decision Matrix

| Module | Criticality | Latency Tolerance | Strategy |
| :--- | :---: | :---: | :--- |
| **Media Upload API** | High | Medium | Exponential Backoff Retries + Outbox Pattern |
| **Real-Time WSS Hubs** | High | Low | Multi-Hub Redis Backplane + Auto Failover (Backoff) |
| **AI Inference Worker** | Medium | High | Circuit Breaker + Dead Letter Queue (DLQ) |
| **Status Read Queries** | Medium | Low | CQRS Read Projection + Cache Fallback |

---

## 3. Clean Architecture Layers

* `src/presentation/` — Express routes, Zod schema validation, HTTP security middleware (`helmet`, rate limits).
* `src/application/` — Use cases, Commands, Queries, and Handlers.
* `src/domain/` — Pure business entities, domain events, and repository/bus interfaces.
* `src/infrastructure/` — PostgreSQL (`pg`), RabbitMQ (`amqplib`), MinIO S3, Transformers/ONNX, WSS (`ws`), Redis, Winston, Prometheus.
