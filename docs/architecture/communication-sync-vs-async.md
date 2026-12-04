# Communication: Synchronous vs. Asynchronous

In a distributed backend, choosing **when to wait** (synchronous) and **when to use background messages** (asynchronous) is one of the most important architecture decisions.

---

## 1. Where We Use Synchronous Communication (Wait Right Now)

We use synchronous calls (`HTTP` or direct `SQL`) **only when the step is fast and the user needs an immediate answer**:

* **Checking the uploaded file:** Validating file size (<= 10 MiB) and binary type takes a few milliseconds.
* **Saving the initial record:** Writing the upload command and Outbox row in PostgreSQL (`write_db`) inside one quick transaction.
* **Reading image status (`GET /api/v1/media/:id`):** Querying `read_db` by primary key returns the current status right away.

---

## 2. Where We Use Asynchronous Communication (Do Not Block)

We use asynchronous messages (**RabbitMQ** and **WebSockets + Redis**) **whenever a task is slow or needs to reach many servers**:

* **AI Object Detection (RabbitMQ):** Running YOLOS on an image takes seconds. Sending `MediaUploaded` to RabbitMQ frees the API immediately (`HTTP 202 Accepted`).
* **Updating the Read Database (RabbitMQ):** The `sync-worker` updates `read_db` in the background (`MediaStateChanged`), keeping writes and reads independent.
* **Notifying the User Live (WSS + Redis Pub/Sub):** Instead of forcing the browser to ask *"is it ready yet?"* every second, the server pushes the result over an open WebSocket tunnel.

---

## Summary Comparison

| Flow | Style | Tool Used | Why? |
| :--- | :---: | :--- | :--- |
| Upload validation & receipt | **Synchronous** | HTTP (`Express`) | User needs to know immediately if the file was accepted. |
| AI object detection | **Asynchronous** | **RabbitMQ** | Heavy CPU task; queue prevents timeouts and data loss. |
| Read DB projection sync | **Asynchronous** | **RabbitMQ** | Keeps read queries fast without slowing down writes. |
| Client completion alert | **Asynchronous** | **WSS + Redis** | Instant push notification with very low network cost. |
