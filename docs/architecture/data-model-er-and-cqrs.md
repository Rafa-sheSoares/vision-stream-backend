# Data Model (ER & CQRS)

VisionStream uses **CQRS (Command Query Responsibility Segregation)** with two separate PostgreSQL databases so heavy writes never slow down user searches.

---

## 1. Write Database (`write_db`) — Source of Truth

The Write Database stores projects, media commands, and the **Transactional Outbox** (which guarantees we never save an image without also sending its RabbitMQ event).

```mermaid
erDiagram
    USERS ||--o{ PROJECTS : owns
    PROJECTS ||--o{ MEDIA : contains
    MEDIA ||--o{ OUTBOX_EVENTS : triggers

    USERS {
        uuid id PK
        string email UK
        string password_hash
        string role "admin | analyst | viewer"
        timestamp created_at
    }

    PROJECTS {
        uuid id PK
        uuid owner_id FK
        string name
        string description
        string category
        timestamp created_at
        timestamp updated_at
    }

    MEDIA {
        uuid id PK
        uuid project_id FK
        uuid owner_id FK
        string file_name
        string original_url
        string processed_svg_url
        string status "UPLOADED | PROCESSED | ERROR"
        int version
        timestamp created_at
        timestamp updated_at
    }

    OUTBOX_EVENTS {
        uuid event_id PK
        string event_type
        jsonb payload
        timestamp created_at
        timestamp published_at "NULL until sent to RabbitMQ"
    }

    RESULT_INBOX {
        uuid event_id PK
        timestamp processed_at "Prevents duplicate AI results"
    }
```

---

## 2. Read Database (`read_db`) — Fast Query Projections

The Read Database has a flat, fast table designed purely for `GET /api/v1/media/:id` and project dashboards:

```mermaid
erDiagram
    MEDIA_STATUS {
        uuid media_id PK
        uuid project_id
        uuid owner_id
        string status "UPLOADED | PROCESSED | ERROR"
        string original_url
        string svg_url
        jsonb detections "Detected objects & scores"
        string error_message
        int version "Only updates if incoming version is newer"
        timestamp updated_at
    }

    PROJECTION_INBOX {
        uuid event_id PK
        timestamp applied_at "Idempotency guard"
    }
```

### Why Use Inbox + Version Numbers?
Message queues deliver messages *at least once*. If the same message arrives twice, `PROJECTION_INBOX` ignores the copy. If an old `UPLOADED` (v1) event arrives *after* `PROCESSED` (v2), the `version` check prevents overwriting the newer result.
