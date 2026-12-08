import type { DomainEventEnvelope } from "../../domain/media/media-types.js";

export type EventHandler = (envelope: DomainEventEnvelope) => Promise<void>;

export interface DeadLetterEntry {
  queue: string;
  envelope: DomainEventEnvelope;
  reason: string;
  attempts: number;
  failedAt: string;
}

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface EventBusHooks {
  onRetry?: (envelope: DomainEventEnvelope, attempt: number, error: unknown) => void;
  onDeadLetter?: (entry: DeadLetterEntry) => Promise<void> | void;
}

export class ResilientEventBus {
  private readonly subscribers = new Map<string, EventHandler[]>();
  private readonly dlq: DeadLetterEntry[] = [];
  private publishedCount = 0;
  private deliveredCount = 0;
  private retriedCount = 0;
  private hooks: EventBusHooks = {};

  constructor(
    private readonly retryPolicy: RetryPolicy = {
      maxAttempts: 3,
      baseDelayMs: 60,
      maxDelayMs: 500
    },
    hooks: EventBusHooks = {}
  ) {
    this.hooks = hooks;
  }

  setHooks(hooks: EventBusHooks): void {
    this.hooks = { ...this.hooks, ...hooks };
  }

  subscribe(eventType: DomainEventEnvelope["eventType"], handler: EventHandler): void {
    const list = this.subscribers.get(eventType) ?? [];
    list.push(handler);
    this.subscribers.set(eventType, list);
  }

  async publish(envelope: DomainEventEnvelope): Promise<void> {
    this.publishedCount += 1;
    const handlers = this.subscribers.get(envelope.eventType) ?? [];
    for (const handler of handlers) {
      void this.deliverWithBackoff(envelope, handler);
    }
  }

  private async deliverWithBackoff(envelope: DomainEventEnvelope, handler: EventHandler): Promise<void> {
    let attempt = 0;
    while (attempt < this.retryPolicy.maxAttempts) {
      attempt += 1;
      try {
        await handler(envelope);
        this.deliveredCount += 1;
        return;
      } catch (err) {
        if (attempt >= this.retryPolicy.maxAttempts) {
          const entry: DeadLetterEntry = {
            queue: envelope.eventType,
            envelope,
            reason: err instanceof Error ? err.message : "Unknown consumer error",
            attempts: attempt,
            failedAt: new Date().toISOString()
          };
          this.dlq.push(entry);
          if (this.hooks.onDeadLetter) {
            await this.hooks.onDeadLetter(entry);
          }
          return;
        }
        this.retriedCount += 1;
        this.hooks.onRetry?.(envelope, attempt, err);
        const delay = Math.min(
          this.retryPolicy.maxDelayMs,
          this.retryPolicy.baseDelayMs * 2 ** (attempt - 1)
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  getStats() {
    return {
      publishedCount: this.publishedCount,
      deliveredCount: this.deliveredCount,
      retriedCount: this.retriedCount,
      dlqCount: this.dlq.length,
      recentDlq: this.dlq.slice(-10).reverse()
    };
  }
}
