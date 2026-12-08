export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  resetTimeoutMs?: number;
  halfOpenSuccessThreshold?: number;
}

export class CircuitOpenError extends Error {
  constructor(message = "Circuit breaker is OPEN; fast-failing request.") {
    super(message);
    this.name = "CircuitOpenError";
  }
}

export class CircuitBreaker {
  private state: CircuitState = "CLOSED";
  private consecutiveFailures = 0;
  private halfOpenSuccesses = 0;
  private openedAt = 0;
  private totalTrips = 0;

  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly halfOpenSuccessThreshold: number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 4;
    this.resetTimeoutMs = options.resetTimeoutMs ?? 5_000;
    this.halfOpenSuccessThreshold = options.halfOpenSuccessThreshold ?? 2;
  }

  getSnapshot() {
    this.checkHalfOpenTransition();
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      failureThreshold: this.failureThreshold,
      resetTimeoutMs: this.resetTimeoutMs,
      totalTrips: this.totalTrips
    };
  }

  forceState(newState: CircuitState): void {
    this.state = newState;
    if (newState === "OPEN") {
      this.openedAt = Date.now();
      this.totalTrips += 1;
    } else if (newState === "CLOSED") {
      this.consecutiveFailures = 0;
      this.halfOpenSuccesses = 0;
    }
  }

  private checkHalfOpenTransition(): void {
    if (this.state === "OPEN" && Date.now() - this.openedAt >= this.resetTimeoutMs) {
      this.state = "HALF_OPEN";
      this.halfOpenSuccesses = 0;
    }
  }

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    this.checkHalfOpenTransition();

    if (this.state === "OPEN") {
      throw new CircuitOpenError();
    }

    try {
      const result = await operation();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      throw err;
    }
  }

  private onSuccess(): void {
    this.consecutiveFailures = 0;
    if (this.state === "HALF_OPEN") {
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.halfOpenSuccessThreshold) {
        this.state = "CLOSED";
        this.halfOpenSuccesses = 0;
      }
    }
  }

  private onFailure(): void {
    this.consecutiveFailures += 1;
    if (this.state === "HALF_OPEN" || this.consecutiveFailures >= this.failureThreshold) {
      this.state = "OPEN";
      this.openedAt = Date.now();
      this.totalTrips += 1;
    }
  }
}
