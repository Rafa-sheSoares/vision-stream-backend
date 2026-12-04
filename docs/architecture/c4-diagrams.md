# C4 Diagrams

The C4 model shows the architecture at three zoom levels: **Context** (Level 1), **Containers** (Level 2), and **Components inside the API** (Level 3).

---

## Level 1 — System Context

Who uses VisionStream and how they interact with it at a high level:

```mermaid
flowchart LR
    User(["User / Client App\nUploads images and views AI results"])
    VS["VisionStream Platform\nStores images, runs AI detection in the background,\nand pushes live updates"]

    User -->|"HTTPS: Upload image & query status"| VS
    VS -->|"WSS: Real-time processing updates"| User
    VS -->|"HTTP Cache: Annotated SVG result"| User
```

---

## Level 2 — Containers (Executable Services)

Each box below is a separate running container in Docker Compose:

```mermaid
flowchart TB
    User(["Client App"])

    subgraph Platform["VisionStream Distributed Platform"]
        API["Backend API\n(Node.js + Express 5)"]
        RMQ["RabbitMQ\n(Durable Event Bus)"]
        AI["AI Worker\n(Transformers.js + YOLOS-tiny)"]
        Sync["CQRS Sync Worker\n(Outbox Publisher + Read Updater)"]
        WDB[("PostgreSQL Write DB\nCommands + Outbox")]
        RDB[("PostgreSQL Read DB\nFast Status Projections")]
        MinIO[("MinIO S3\nObject Storage")]
        CDN["Nginx Proxy\nLocal CDN Cache"]
        Hub1["WSS Hub 1 (:3443)"]
        Hub2["WSS Hub 2 (:3444)"]
        Redis[("Redis 7\nPub/Sub Backplane")]
    end

    User -->|"POST / GET"| API
    API --> MinIO
    API --> WDB
    Sync --> WDB
    Sync --> RMQ
    RMQ --> AI
    AI --> MinIO
    AI --> RMQ
    RMQ --> Sync
    Sync --> RDB
    API --> RDB
    MinIO --> CDN
    CDN --> User
    RMQ --> Hub1
    Hub1 <--> Redis
    Hub2 <--> Redis
    User <-->|"WSS (TLS 1.2+)"| Hub1
    User -.->|"Auto Failover"| Hub2
```

---

## Level 3 — Inside the Backend API (Clean Architecture)

How code is organized inside `src/` so business rules stay independent from external tools:

```mermaid
flowchart TB
    subgraph Presentation["1. Presentation Layer (src/presentation)"]
        Routes["Express Routes & Controllers\nInput validation, Multer, HTTP Metrics"]
    end

    subgraph Application["2. Application Layer (src/application)"]
        Cmd["UploadMediaCommandHandler"]
        Qry["GetMediaStatusQueryHandler"]
    end

    subgraph Domain["3. Domain Layer (src/domain)"]
        Rules["Core Entities & Domain Events\nInterfaces: MediaStorage, EventBus, WriteStore, ReadStore"]
    end

    subgraph Infrastructure["4. Infrastructure Layer (src/infrastructure)"]
        Adapters["PostgreSQL (pg) · RabbitMQ · MinIO S3 · WSS · Redis"]
    end

    Routes --> Cmd
    Routes --> Qry
    Cmd --> Rules
    Qry --> Rules
    Adapters -.->|"Implements interfaces"| Rules
```
