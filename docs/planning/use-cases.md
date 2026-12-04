# Use Cases

This document describes the main actions a user can take in **VisionStream** in simple terms.

---

## Overview Diagram

```mermaid
flowchart LR
    User(["Authenticated User"])
    UC1["UC-01: Create & Manage Projects"]
    UC2["UC-02: Upload an Image for AI Analysis"]
    UC3["UC-03: Check Processing Status"]
    UC4["UC-04: Receive Live Notification"]
    UC5["UC-05: Download Processed Result"]

    User --> UC1
    User --> UC2
    User --> UC3
    User --> UC4
    User --> UC5
```

---

## Detailed Use Cases

### UC-01: Create and Manage Visual Projects
* **Goal:** Organize images inside personal folders called "Projects".
* **How it works:** The user sends a project name and optional description. The server creates a unique ID and links the project to that user. Users can only see and edit their own projects.

### UC-02: Upload an Image for AI Analysis
* **Goal:** Send an image to find objects without waiting on a frozen screen.
* **How it works:**
  1. The user uploads a photo (up to 10 MB) linked to a project.
  2. The system checks the real file type (PNG, JPEG, WebP).
  3. The system saves the file, creates a background job, and immediately returns `HTTP 202 Accepted` with a `mediaId`.

### UC-03: Check Processing Status
* **Goal:** See if an image is still waiting, finished, or had an error.
* **How it works:** At any time, the user requests `GET /api/v1/media/{mediaId}` and gets a fast answer from the Read Database (`UPLOADED`, `PROCESSED`, or `ERROR`).

### UC-04: Receive Live Notification
* **Goal:** Know the exact moment the AI finishes, without refreshing the page.
* **How it works:** The client opens a secure WebSocket (`WSS`) connection. When the AI worker finishes, the hub pushes a live JSON message to that user.

### UC-05: Download Processed Result
* **Goal:** Open the final annotated SVG image quickly.
* **How it works:** The user opens the result URL. Nginx delivers the SVG directly from cache so it loads fast.
