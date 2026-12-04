# ADR-006: Language (TypeScript) and Local AI Inference (YOLOS-tiny)

* **Status:** Accepted
* **Purpose:** Run real computer vision object detection reproducibly on any machine without paid cloud API keys or expensive GPUs.

## Context
Using paid external Vision APIs requires secret keys, costs money per image, and makes it hard for reviewers to run the project locally. Meanwhile, full PyTorch GPU setups are heavy to ship alongside a Node.js backend.

## Decision
Build the entire backend and workers in **Node.js + TypeScript**, using **`@huggingface/transformers`** with the quantized **`Xenova/yolos-tiny` (`q8`)** model on CPU:
* Enforces a max pixel limit (16MP) and confidence threshold (`0.5`).
* Generates a lightweight annotated **SVG** overlay + JSON detections.

## Why & Consequences
* **Good:** 100% free, works offline after first model cache, uses one single language (TypeScript) across the whole repo, and produces real AI detections.
* **Trade-off:** CPU inference takes ~1–3 seconds per image, which is why our asynchronous RabbitMQ + Circuit Breaker design is essential.
