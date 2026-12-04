# Functional Requirements

Functional requirements explain **what features and rules** the system must provide.

---

## 1. Projects & Access Control
* **FR-01 (User Isolation):** Every project and image belongs to one `ownerId`. A user can never read, edit, or delete another user's data.
* **FR-02 (Unique Project Names):** Project names are required (1 to 120 characters) and must be unique per user.
* **FR-03 (Safe Deletion):** A project can only be deleted if it has no images inside it (`409 Conflict` otherwise).

## 2. Image Upload & Validation
* **FR-04 (File Limits):** The API accepts `multipart/form-data` uploads up to **10 MiB** per image.
* **FR-05 (Real File Check):** The server checks the binary signature of the file (magic bytes), not just the `.jpg` or `.png` file name, to block fake or unsafe files.
* **FR-06 (Immediate Receipt):** Valid uploads return `HTTP 202 Accepted` with `mediaId`, `eventId`, `status: "UPLOADED"`, and `fileUrl`.

## 3. Background AI Processing
* **FR-07 (Object Detection):** A background worker consumes `MediaUploaded` events and detects objects (such as people and vehicles) with confidence scores and bounding boxes.
* **FR-08 (Annotated Output):** When detection succeeds, the worker generates an annotated **SVG** overlay and JSON metadata, then publishes `MediaProcessed`.
* **FR-09 (Error Reporting):** If an image is corrupted or exceeds pixel limits, the worker publishes `ProcessingError` with a clear reason.

## 4. Queries & Real-Time Updates
* **FR-10 (Status Lookup):** `GET /api/v1/media/{mediaId}` returns the current processing state, detected objects, or error message.
* **FR-11 (Live Push):** Connected WebSocket clients receive real-time notifications for their own images when processing completes or fails.
