# ADR-001: Message Broker (RabbitMQ for Tasks, Redis for Real-Time)

* **Status:** Accepted
* **Purpose:** Choose the right messaging tool so no uploaded image is lost and live alerts stay fast.

## Context
When users upload heavy images, our API cannot make them wait while AI runs. At the same time, we run multiple WebSocket hubs (`3443` and `3444`) that must talk to each other in milliseconds. One single tool is rarely ideal for both durable background jobs and ultra-fast memory broadcasts.

## Decision
Use **RabbitMQ** for durable background task queues (`MediaUploaded`, `MediaProcessed`, `ProcessingError`) and **Redis Pub/Sub** as an in-memory backplane to sync WebSocket hubs.

## Why & Consequences
* **Good:** RabbitMQ saves jobs safely on disk with acknowledgments (`ACK`/DLQ) so no upload is lost if a worker restarts. Redis broadcasts live updates across WebSocket hubs with almost zero delay.
* **Trade-off:** We run two infrastructure containers (RabbitMQ and Redis) in Docker Compose, each doing what it does best.
