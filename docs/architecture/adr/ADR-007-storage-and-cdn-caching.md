# ADR-007: Object Storage (MinIO S3) and CDN Caching (Nginx)

* **Status:** Accepted
* **Purpose:** Keep large image files out of PostgreSQL and deliver final SVG results very fast.

## Context
Saving megabytes of binary image data inside SQL tables makes backups huge and slows down queries. Also, serving popular or recently finished SVG results directly from storage wastes I/O.

## Decision
Store original images and generated SVGs in **MinIO** (an S3-compatible object storage server using AWS Signature V4) behind an **Nginx reverse proxy cache** (`HIT` / `MISS`).

## Why & Consequences
* **Good:** PostgreSQL stays small and fast (storing only URLs and metadata); Nginx serves cached SVGs in milliseconds; switching to AWS S3 + CloudFront in cloud production requires zero domain changes.
* **Trade-off:** Local Docker setup runs one MinIO container and one Nginx container instead of a global multi-region CDN.
