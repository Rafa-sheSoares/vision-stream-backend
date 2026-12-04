# ADR-002: Initial Scope and System Boundaries

* **Status:** Accepted
* **Purpose:** Define clear project limits so the core pipeline works reliably from end to end before adding extra features.

## Context
Media platforms can grow too big very quickly (video editing, custom AI training, billing, complex dashboards). Trying to build everything at once leads to half-finished code and weak reliability.

## Decision
Bound the system strictly around **asynchronous image analysis and real-time delivery**:
* **Included:** User/Project isolation, safe image upload (`<= 10 MiB`, binary type check), RabbitMQ event bus, local AI object detection (SVG + JSON output), dual-database CQRS, S3 storage + Nginx cache, hardened multi-hub WSS, and full observability.
* **Out of initial scope:** Video streaming, custom model training, and external paid cloud billing.

## Why & Consequences
* **Good:** Every included feature is complete, tested, observable, and resilient.
* **Trade-off:** Advanced media types (such as video) are left for future iterations, which Clean Architecture makes easy to add later.
