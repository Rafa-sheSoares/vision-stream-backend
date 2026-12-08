import { randomUUID } from "node:crypto";
import type {
  DetectedObject,
  DomainEventEnvelope,
  MediaReadProjection,
  MediaWriteRecord,
  OutboxEvent
} from "../../domain/media/media-types.js";
import type { ResilientEventBus } from "../messaging/event-bus.js";

export class CqrsWriteStore {
  private readonly mediaTable = new Map<string, MediaWriteRecord>();
  private readonly outboxTable = new Map<string, OutboxEvent>();
  private readonly resultInbox = new Set<string>();

  async insertUploadWithOutbox(
    record: MediaWriteRecord,
    correlationId: string,
    extraData: { storageKey: string }
  ): Promise<{ outboxUploadEventId: string }> {
    this.mediaTable.set(record.id, { ...record });

    const uploadEventId = randomUUID();
    const stateEventId = randomUUID();
    const now = record.createdAt;

    this.outboxTable.set(uploadEventId, {
      eventId: uploadEventId,
      eventType: "MediaUploaded",
      correlationId,
      createdAt: now,
      publishedAt: null,
      payload: {
        mediaId: record.id,
        projectId: record.projectId,
        ownerId: record.ownerId,
        fileName: record.fileName,
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes,
        width: record.width,
        height: record.height,
        originalUrl: record.originalUrl,
        storageKey: extraData.storageKey,
        version: record.version,
        createdAt: record.createdAt
      }
    });

    this.outboxTable.set(stateEventId, {
      eventId: stateEventId,
      eventType: "MediaStateChanged",
      correlationId,
      createdAt: now,
      publishedAt: null,
      payload: {
        mediaId: record.id,
        projectId: record.projectId,
        ownerId: record.ownerId,
        fileName: record.fileName,
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes,
        width: record.width,
        height: record.height,
        status: record.status,
        originalUrl: record.originalUrl,
        svgUrl: null,
        detections: [],
        modelUsed: null,
        errorMessage: null,
        version: record.version,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt
      }
    });

    return { outboxUploadEventId: uploadEventId };
  }

  async applyProcessingOutcomeWithOutbox(params: {
    incomingEventId: string;
    correlationId: string;
    mediaId: string;
    status: "PROCESSED" | "ERROR";
    svgUrl: string | null;
    detections: DetectedObject[];
    modelUsed: string | null;
    errorMessage: string | null;
  }): Promise<boolean> {
    if (this.resultInbox.has(params.incomingEventId)) {
      return false; // Deduplicated by result_inbox
    }
    const existing = this.mediaTable.get(params.mediaId);
    if (!existing) return false;

    this.resultInbox.add(params.incomingEventId);
    const nextVersion = existing.version + 1;
    const now = new Date().toISOString();

    const updated: MediaWriteRecord = {
      ...existing,
      status: params.status,
      processedSvgUrl: params.svgUrl,
      detections: params.detections,
      errorMessage: params.errorMessage,
      version: nextVersion,
      updatedAt: now
    };
    this.mediaTable.set(updated.id, updated);

    const stateEventId = randomUUID();
    this.outboxTable.set(stateEventId, {
      eventId: stateEventId,
      eventType: "MediaStateChanged",
      correlationId: params.correlationId,
      createdAt: now,
      publishedAt: null,
      payload: {
        mediaId: updated.id,
        projectId: updated.projectId,
        ownerId: updated.ownerId,
        fileName: updated.fileName,
        mimeType: updated.mimeType,
        sizeBytes: updated.sizeBytes,
        width: updated.width,
        height: updated.height,
        status: updated.status,
        originalUrl: updated.originalUrl,
        svgUrl: updated.processedSvgUrl,
        detections: updated.detections,
        modelUsed: params.modelUsed,
        errorMessage: updated.errorMessage,
        version: updated.version,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt
      }
    });

    return true;
  }

  async flushPendingOutbox(bus: ResilientEventBus): Promise<number> {
    let flushed = 0;
    for (const entry of this.outboxTable.values()) {
      if (entry.publishedAt !== null) continue;
      entry.publishedAt = new Date().toISOString();
      flushed += 1;
      await bus.publish({
        eventId: entry.eventId,
        eventType: entry.eventType,
        correlationId: entry.correlationId,
        timestamp: entry.publishedAt,
        data: entry.payload
      });
    }
    return flushed;
  }

  async getById(mediaId: string): Promise<MediaWriteRecord | null> {
    return this.mediaTable.get(mediaId) ?? null;
  }

  async hasMediaInProject(projectId: string): Promise<boolean> {
    for (const item of this.mediaTable.values()) {
      if (item.projectId === projectId) return true;
    }
    return false;
  }

  getStats() {
    let pendingOutbox = 0;
    let publishedOutbox = 0;
    for (const e of this.outboxTable.values()) {
      if (e.publishedAt) publishedOutbox += 1;
      else pendingOutbox += 1;
    }
    return {
      writeRecords: this.mediaTable.size,
      pendingOutbox,
      publishedOutbox,
      resultInboxDeduplicatedKeys: this.resultInbox.size
    };
  }
}

export class CqrsReadStore {
  private readonly projections = new Map<string, MediaReadProjection>();
  private readonly projectionInbox = new Set<string>();
  private duplicateEventsIgnored = 0;
  private staleVersionsIgnored = 0;

  async applyStateChangedEvent(envelope: DomainEventEnvelope): Promise<boolean> {
    if (this.projectionInbox.has(envelope.eventId)) {
      this.duplicateEventsIgnored += 1;
      return false;
    }
    this.projectionInbox.add(envelope.eventId);

    const d = envelope.data as unknown as MediaReadProjection;
    const current = this.projections.get(d.mediaId);
    if (current && d.version <= current.version) {
      this.staleVersionsIgnored += 1;
      return false;
    }

    this.projections.set(d.mediaId, { ...d });
    return true;
  }

  async findByIdAndOwner(mediaId: string, ownerId: string): Promise<MediaReadProjection | null> {
    const found = this.projections.get(mediaId);
    if (!found || found.ownerId !== ownerId) return null;
    return found;
  }

  async listByOwner(ownerId: string, projectId?: string): Promise<MediaReadProjection[]> {
    let items = Array.from(this.projections.values()).filter((m) => m.ownerId === ownerId);
    if (projectId) {
      items = items.filter((m) => m.projectId === projectId);
    }
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getStats() {
    return {
      readProjections: this.projections.size,
      inboxProcessedEvents: this.projectionInbox.size,
      duplicateEventsIgnored: this.duplicateEventsIgnored,
      staleVersionsIgnored: this.staleVersionsIgnored
    };
  }
}
