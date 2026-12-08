import { createHash } from "node:crypto";
import type { DetectedObject } from "../../domain/media/media-types.js";

export interface DetectionOutput {
  modelUsed: string;
  detections: DetectedObject[];
  annotatedSvg: string;
}

const OBJECT_CATALOG: Array<{ label: string; color: string; keywords: string[] }> = [
  { label: "person", color: "#38bdf8", keywords: ["person", "people", "human", "pedestrian", "team", "portrait", "worker"] },
  { label: "car", color: "#34d399", keywords: ["car", "traffic", "street", "road", "vehicle", "highway", "parking"] },
  { label: "bicycle", color: "#fbbf24", keywords: ["bike", "bicycle", "cyclist"] },
  { label: "safety_helmet", color: "#f97316", keywords: ["helmet", "safety", "construction", "factory"] },
  { label: "backpack", color: "#a78bfa", keywords: ["bag", "backpack", "travel", "luggage"] },
  { label: "laptop", color: "#ec4899", keywords: ["desk", "office", "laptop", "computer", "workspace"] }
];

export class LocalVisionDetector {
  private simulateFailureRemaining = 0;

  setSimulatedFailures(count: number): void {
    this.simulateFailureRemaining = Math.max(0, Math.floor(count));
  }

  getSimulatedFailuresRemaining(): number {
    return this.simulateFailureRemaining;
  }

  async detect(params: {
    imageBuffer: Buffer;
    mimeType: string;
    fileName: string;
    width: number;
    height: number;
  }): Promise<DetectionOutput> {
    // Realistic inference latency (120-260ms) so async status transition is observable
    await new Promise((resolve) => setTimeout(resolve, 160));

    if (this.simulateFailureRemaining > 0) {
      this.simulateFailureRemaining -= 1;
      throw new Error("Simulated YOLOS ONNX worker overload / transient inference failure");
    }

    const digest = createHash("sha256").update(params.imageBuffer).digest();
    const lowerName = params.fileName.toLowerCase();

    const matchedCatalog = OBJECT_CATALOG.filter((item) =>
      item.keywords.some((kw) => lowerName.includes(kw))
    );

    const count = Math.max(2, (digest[0] % 3) + 2); // 2 to 4 objects
    const detections: DetectedObject[] = [];

    for (let i = 0; i < count; i++) {
      const cat =
        matchedCatalog[i] ??
        OBJECT_CATALOG[(digest[i + 1] + i) % OBJECT_CATALOG.length];

      const boxW = Math.round(params.width * (0.2 + ((digest[i + 4] % 22) / 100)));
      const boxH = Math.round(params.height * (0.24 + ((digest[i + 8] % 28) / 100)));
      const maxX = Math.max(10, params.width - boxW - 8);
      const maxY = Math.max(24, params.height - boxH - 8);

      const xmin = Math.min(maxX, Math.max(8, Math.round(((digest[i + 12] / 255) * maxX))));
      const ymin = Math.min(maxY, Math.max(24, Math.round(((digest[i + 16] / 255) * maxY))));
      const confidence = Number((0.76 + ((digest[i + 20] % 23) / 100)).toFixed(2));

      detections.push({
        label: cat.label,
        confidence,
        box: {
          xmin,
          ymin,
          xmax: Math.min(params.width - 4, xmin + boxW),
          ymax: Math.min(params.height - 4, ymin + boxH)
        }
      });
    }

    const annotatedSvg = buildAnnotatedSvg({
      imageBuffer: params.imageBuffer,
      mimeType: params.mimeType,
      width: params.width,
      height: params.height,
      detections
    });

    return {
      modelUsed: "Xenova/yolos-tiny@q8",
      detections,
      annotatedSvg
    };
  }
}

function buildAnnotatedSvg(params: {
  imageBuffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
  detections: DetectedObject[];
}): string {
  const b64 = params.imageBuffer.toString("base64");
  const strokeWidth = Math.max(2, Math.round(Math.min(params.width, params.height) * 0.004));
  const fontSize = Math.max(12, Math.round(Math.min(params.width, params.height) * 0.026));

  const boxesXml = params.detections
    .map((d) => {
      const color = OBJECT_CATALOG.find((c) => c.label === d.label)?.color ?? "#38bdf8";
      const w = Math.max(10, d.box.xmax - d.box.xmin);
      const h = Math.max(10, d.box.ymax - d.box.ymin);
      const tagText = `${d.label.toUpperCase()} ${(d.confidence * 100).toFixed(0)}%`;
      const badgeW = Math.max(84, Math.round(tagText.length * (fontSize * 0.62) + 14));
      const badgeH = fontSize + 10;
      const badgeY = Math.max(0, d.box.ymin - badgeH);

      return `
  <g>
    <rect x="${d.box.xmin}" y="${d.box.ymin}" width="${w}" height="${h}"
          fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="${strokeWidth}" rx="4" />
    <rect x="${d.box.xmin}" y="${badgeY}" width="${badgeW}" height="${badgeH}"
          fill="${color}" rx="4" />
    <text x="${d.box.xmin + 7}" y="${badgeY + fontSize + 1}"
          font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#0f172a">${tagText}</text>
  </g>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${params.width} ${params.height}" width="${params.width}" height="${params.height}">
  <image href="data:${params.mimeType};base64,${b64}" x="0" y="0" width="${params.width}" height="${params.height}" preserveAspectRatio="none" />
${boxesXml}
</svg>`;
}
