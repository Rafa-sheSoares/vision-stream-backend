export interface StoredObject {
  key: string;
  content: Buffer;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export class CachedMediaStorage {
  private readonly bucket = new Map<string, StoredObject>();
  private readonly edgeCache = new Map<string, { content: Buffer; mimeType: string; cachedAt: number }>();
  private cacheHits = 0;
  private cacheMisses = 0;

  async putObject(key: string, content: Buffer, mimeType: string): Promise<StoredObject> {
    const obj: StoredObject = {
      key,
      content,
      mimeType,
      sizeBytes: content.length,
      createdAt: new Date().toISOString()
    };
    this.bucket.set(key, obj);
    this.edgeCache.delete(key);
    return obj;
  }

  async getObjectWithCache(
    key: string
  ): Promise<{ content: Buffer; mimeType: string; cacheStatus: "HIT" | "MISS" } | null> {
    const cached = this.edgeCache.get(key);
    if (cached) {
      this.cacheHits += 1;
      return { content: cached.content, mimeType: cached.mimeType, cacheStatus: "HIT" };
    }

    const stored = this.bucket.get(key);
    if (!stored) return null;

    this.cacheMisses += 1;
    this.edgeCache.set(key, {
      content: stored.content,
      mimeType: stored.mimeType,
      cachedAt: Date.now()
    });

    return { content: stored.content, mimeType: stored.mimeType, cacheStatus: "MISS" };
  }

  getStats() {
    const totalBytes = Array.from(this.bucket.values()).reduce((acc, item) => acc + item.sizeBytes, 0);
    return {
      storedObjects: this.bucket.size,
      cachedObjects: this.edgeCache.size,
      totalBytes,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses
    };
  }
}
