export type MediaStatus = "UPLOADED" | "PROCESSING" | "PROCESSED" | "ERROR";

export interface DetectedObject {
  label: string;
  confidence: number;
  box: {
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
  };
}

export interface MediaWriteRecord {
  id: string;
  projectId: string;
  ownerId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  originalUrl: string;
  processedSvgUrl: string | null;
  status: MediaStatus;
  detections: DetectedObject[];
  errorMessage: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface OutboxEvent {
  eventId: string;
  eventType: "MediaUploaded" | "MediaStateChanged";
  correlationId: string;
  payload: Record<string, unknown>;
  createdAt: string;
  publishedAt: string | null;
}

export interface MediaReadProjection {
  mediaId: string;
  projectId: string;
  ownerId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  status: MediaStatus;
  originalUrl: string;
  svgUrl: string | null;
  detections: DetectedObject[];
  modelUsed: string | null;
  errorMessage: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface DomainEventEnvelope<T = Record<string, unknown>> {
  eventId: string;
  eventType: "MediaUploaded" | "MediaProcessed" | "ProcessingError" | "MediaStateChanged";
  correlationId: string;
  timestamp: string;
  data: T;
}
