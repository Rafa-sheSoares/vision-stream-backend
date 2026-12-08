import { randomUUID } from "node:crypto";
import { AppError } from "../../domain/errors/app-error.js";
import type { DomainEventEnvelope, MediaReadProjection, MediaWriteRecord } from "../../domain/media/media-types.js";
import type { ProjectRepository } from "../../domain/projects/project.js";
import { inspectImageBuffer } from "../../infrastructure/media/binary-image-inspector.js";
import { createSamplePngBuffer } from "../../infrastructure/media/sample-png.js";
import type { LocalVisionDetector } from "../../infrastructure/ai/vision-detector.js";
import type { DeadLetterEntry, ResilientEventBus } from "../../infrastructure/messaging/event-bus.js";
import type { CqrsReadStore, CqrsWriteStore } from "../../infrastructure/persistence/cqrs-media-stores.js";
import type { CircuitBreaker, CircuitState } from "../../infrastructure/resilience/circuit-breaker.js";
import type { CachedMediaStorage } from "../../infrastructure/storage/media-storage.js";
import type { MetricsCollector } from "../../shared/observability/metrics.js";

export type RealtimeNotifier = (ownerId: string, event: DomainEventEnvelope) => void;

export interface MediaServiceDeps {
  projectRepo: ProjectRepository;
  writeStore: CqrsWriteStore;
  readStore: CqrsReadStore;
  storage: CachedMediaStorage;
  eventBus: ResilientEventBus;
  detector: LocalVisionDetector;
  circuitBreaker: CircuitBreaker;
  metrics?: MetricsCollector;
}

export class MediaService {
  private realtimeNotifier?: RealtimeNotifier;
  private readonly recentEvents: DomainEventEnvelope[] = [];

  constructor(private readonly deps: MediaServiceDeps) {
    this.wireEventConsumers();
    this.syncCircuitGauge();
  }

  setRealtimeNotifier(notifier: RealtimeNotifier): void {
    this.realtimeNotifier = notifier;
  }

  private recordTimeline(envelope: DomainEventEnvelope): void {
    this.recentEvents.push(envelope);
    if (this.recentEvents.length > 35) {
      this.recentEvents.shift();
    }
  }

  private syncCircuitGauge(): void {
    if (!this.deps.metrics) return;
    const state = this.deps.circuitBreaker.getSnapshot().state;
    const numeric = state === "CLOSED" ? 0 : state === "HALF_OPEN" ? 1 : 2;
    this.deps.metrics.circuitBreakerStateGauge.set(numeric);
  }

  private wireEventConsumers(): void {
    const { eventBus, writeStore, readStore, storage, detector, circuitBreaker, metrics } = this.deps;

    eventBus.setHooks({
      onRetry: () => {
        metrics?.aiJobsTotal.inc({ outcome: "retried" });
        this.syncCircuitGauge();
      },
      onDeadLetter: async (entry: DeadLetterEntry) => {
        metrics?.aiJobsTotal.inc({ outcome: "dlq_error" });
        this.syncCircuitGauge();

        if (entry.envelope.eventType !== "MediaUploaded") return;
        const data = entry.envelope.data as {
          mediaId?: string;
          ownerId?: string;
          projectId?: string;
        };
        if (!data.mediaId || !data.ownerId) return;

        const applied = await writeStore.applyProcessingOutcomeWithOutbox({
          incomingEventId: `${entry.envelope.eventId}:dlq`,
          correlationId: entry.envelope.correlationId,
          mediaId: data.mediaId,
          status: "ERROR",
          svgUrl: null,
          detections: [],
          modelUsed: null,
          errorMessage: entry.reason
        });

        if (applied) {
          await writeStore.flushPendingOutbox(eventBus);
          const errEnvelope: DomainEventEnvelope = {
            eventId: randomUUID(),
            eventType: "ProcessingError",
            correlationId: entry.envelope.correlationId,
            timestamp: new Date().toISOString(),
            data: {
              mediaId: data.mediaId,
              projectId: data.projectId,
              status: "ERROR",
              reason: entry.reason,
              attempts: entry.attempts
            }
          };
          this.recordTimeline(errEnvelope);
          this.realtimeNotifier?.(data.ownerId, errEnvelope);
        }
      }
    });

    // Consumer 1: CQRS Read Model Projector
    eventBus.subscribe("MediaStateChanged", async (envelope) => {
      this.recordTimeline(envelope);
      await readStore.applyStateChangedEvent(envelope);
    });

    // Consumer 2: Async AI Vision Worker (protected by Circuit Breaker)
    eventBus.subscribe("MediaUploaded", async (envelope) => {
      this.recordTimeline(envelope);
      const data = envelope.data as {
        mediaId: string;
        projectId: string;
        ownerId: string;
        fileName: string;
        mimeType: string;
        width: number;
        height: number;
        storageKey: string;
      };

      const storedOriginal = await storage.getObjectWithCache(data.storageKey);
      if (!storedOriginal) {
        throw new Error(`Original object '${data.storageKey}' missing from storage.`);
      }

      const output = await circuitBreaker.execute(() =>
        detector.detect({
          imageBuffer: storedOriginal.content,
          mimeType: data.mimeType,
          fileName: data.fileName,
          width: data.width,
          height: data.height
        })
      );
      this.syncCircuitGauge();

      const svgKey = `processed/${data.mediaId}.svg`;
      await storage.putObject(svgKey, Buffer.from(output.annotatedSvg, "utf8"), "image/svg+xml");
      const svgUrl = `/api/v1/media/${data.mediaId}/svg`;

      const applied = await writeStore.applyProcessingOutcomeWithOutbox({
        incomingEventId: envelope.eventId,
        correlationId: envelope.correlationId,
        mediaId: data.mediaId,
        status: "PROCESSED",
        svgUrl,
        detections: output.detections,
        modelUsed: output.modelUsed,
        errorMessage: null
      });

      if (applied) {
        metrics?.aiJobsTotal.inc({ outcome: "processed" });
        await writeStore.flushPendingOutbox(eventBus);

        const doneEnvelope: DomainEventEnvelope = {
          eventId: randomUUID(),
          eventType: "MediaProcessed",
          correlationId: envelope.correlationId,
          timestamp: new Date().toISOString(),
          data: {
            mediaId: data.mediaId,
            projectId: data.projectId,
            status: "PROCESSED",
            svgUrl,
            detectionsCount: output.detections.length,
            detections: output.detections,
            modelUsed: output.modelUsed
          }
        };
        this.recordTimeline(doneEnvelope);
        this.realtimeNotifier?.(data.ownerId, doneEnvelope);
      }
    });
  }

  async uploadMedia(params: {
    ownerId: string;
    projectId: string;
    fileName: string;
    fileBuffer: Buffer;
    correlationId: string;
  }) {
    const project = await this.deps.projectRepo.findByIdAndOwner(params.projectId, params.ownerId);
    if (!project) {
      throw new AppError(404, "PROJECT_NOT_FOUND", "Target project does not exist or does not belong to you.");
    }

    const inspected = inspectImageBuffer(params.fileBuffer);
    const mediaId = randomUUID();
    const storageKey = `originals/${mediaId}.${inspected.extension}`;

    await this.deps.storage.putObject(storageKey, params.fileBuffer, inspected.mimeType);

    const now = new Date().toISOString();
    const originalUrl = `/api/v1/media/${mediaId}/original`;
    const record: MediaWriteRecord = {
      id: mediaId,
      projectId: params.projectId,
      ownerId: params.ownerId,
      fileName: params.fileName.trim() || `image.${inspected.extension}`,
      mimeType: inspected.mimeType,
      sizeBytes: params.fileBuffer.length,
      width: inspected.width,
      height: inspected.height,
      originalUrl,
      processedSvgUrl: null,
      status: "UPLOADED",
      detections: [],
      errorMessage: null,
      version: 1,
      createdAt: now,
      updatedAt: now
    };

    const { outboxUploadEventId } = await this.deps.writeStore.insertUploadWithOutbox(
      record,
      params.correlationId,
      { storageKey }
    );
    this.deps.metrics?.mediaUploadsTotal.inc({ mime_type: inspected.mimeType });

    await this.deps.writeStore.flushPendingOutbox(this.deps.eventBus);

    return {
      mediaId,
      eventId: outboxUploadEventId,
      projectId: params.projectId,
      status: "UPLOADED" as const,
      width: inspected.width,
      height: inspected.height,
      mimeType: inspected.mimeType,
      statusUrl: `/api/v1/media/${mediaId}`,
      originalUrl
    };
  }

  async uploadSampleScene(params: {
    ownerId: string;
    projectId: string;
    theme: "traffic" | "retail";
    correlationId: string;
  }) {
    const fileName =
      params.theme === "traffic" ? "traffic-car-pedestrian-cam.png" : "retail-person-backpack-cam.png";
    const buffer = createSamplePngBuffer(520, 320, params.theme);
    return this.uploadMedia({
      ownerId: params.ownerId,
      projectId: params.projectId,
      fileName,
      fileBuffer: buffer,
      correlationId: params.correlationId
    });
  }

  async reprocessMedia(ownerId: string, mediaId: string, correlationId: string) {
    const existing = await this.deps.writeStore.getById(mediaId);
    if (!existing || existing.ownerId !== ownerId) {
      throw new AppError(404, "MEDIA_NOT_FOUND", "Media item not found.");
    }

    const ext =
      existing.mimeType === "image/png"
        ? "png"
        : existing.mimeType === "image/jpeg"
          ? "jpg"
          : existing.mimeType === "image/webp"
            ? "webp"
            : "gif";
    const storageKey = `originals/${existing.id}.${ext}`;
    const eventId = randomUUID();

    await this.deps.eventBus.publish({
      eventId,
      eventType: "MediaUploaded",
      correlationId,
      timestamp: new Date().toISOString(),
      data: {
        mediaId: existing.id,
        projectId: existing.projectId,
        ownerId: existing.ownerId,
        fileName: existing.fileName,
        mimeType: existing.mimeType,
        sizeBytes: existing.sizeBytes,
        width: existing.width,
        height: existing.height,
        originalUrl: existing.originalUrl,
        storageKey,
        version: existing.version,
        createdAt: existing.createdAt
      }
    });

    return {
      mediaId: existing.id,
      eventId,
      status: "PROCESSING" as const,
      statusUrl: `/api/v1/media/${existing.id}`
    };
  }

  async getProjection(ownerId: string, mediaId: string): Promise<MediaReadProjection> {
    const found = await this.deps.readStore.findByIdAndOwner(mediaId, ownerId);
    if (!found) {
      throw new AppError(404, "MEDIA_NOT_FOUND", "Media item not found.");
    }
    return found;
  }

  async listProjections(ownerId: string, projectId?: string): Promise<MediaReadProjection[]> {
    return this.deps.readStore.listByOwner(ownerId, projectId);
  }

  async getOriginalAsset(ownerId: string, mediaId: string) {
    const record = await this.deps.writeStore.getById(mediaId);
    if (!record || record.ownerId !== ownerId) {
      throw new AppError(404, "MEDIA_NOT_FOUND", "Media item not found.");
    }
    const ext =
      record.mimeType === "image/png"
        ? "png"
        : record.mimeType === "image/jpeg"
          ? "jpg"
          : record.mimeType === "image/webp"
            ? "webp"
            : "gif";
    const asset = await this.deps.storage.getObjectWithCache(`originals/${mediaId}.${ext}`);
    if (!asset) {
      throw new AppError(404, "ASSET_NOT_FOUND", "Original binary asset not found.");
    }
    return asset;
  }

  async getAnnotatedSvgAsset(ownerId: string, mediaId: string) {
    const record = await this.deps.writeStore.getById(mediaId);
    if (!record || record.ownerId !== ownerId) {
      throw new AppError(404, "MEDIA_NOT_FOUND", "Media item not found.");
    }
    if (record.status !== "PROCESSED") {
      throw new AppError(
        409,
        "MEDIA_NOT_PROCESSED",
        `Annotated SVG is not available while status is '${record.status}'.`
      );
    }
    const asset = await this.deps.storage.getObjectWithCache(`processed/${mediaId}.svg`);
    if (!asset) {
      throw new AppError(404, "SVG_NOT_FOUND", "Annotated SVG asset not found.");
    }
    return asset;
  }

  configureFaultSimulation(input: { simulatedFailures?: number; circuitState?: CircuitState }) {
    if (typeof input.simulatedFailures === "number") {
      this.deps.detector.setSimulatedFailures(input.simulatedFailures);
    }
    if (
      input.circuitState === "CLOSED" ||
      input.circuitState === "OPEN" ||
      input.circuitState === "HALF_OPEN"
    ) {
      this.deps.circuitBreaker.forceState(input.circuitState);
    }
    this.syncCircuitGauge();
    return {
      simulatedFailuresRemaining: this.deps.detector.getSimulatedFailuresRemaining(),
      circuitBreaker: this.deps.circuitBreaker.getSnapshot()
    };
  }

  getDiagnostics(wsStats?: Record<string, unknown>) {
    this.syncCircuitGauge();
    return {
      timestamp: new Date().toISOString(),
      cqrsWriteStore: this.deps.writeStore.getStats(),
      cqrsReadStore: this.deps.readStore.getStats(),
      eventBus: this.deps.eventBus.getStats(),
      storageAndEdgeCache: this.deps.storage.getStats(),
      circuitBreaker: this.deps.circuitBreaker.getSnapshot(),
      aiWorker: {
        model: "Xenova/yolos-tiny@q8",
        simulatedFailuresRemaining: this.deps.detector.getSimulatedFailuresRemaining()
      },
      websocketHub: wsStats ?? { status: "standalone_http_mode" },
      recentEvents: [...this.recentEvents].reverse().slice(0, 15)
    };
  }
}
