import { AppError } from "../../domain/errors/app-error.js";

export const MAX_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_IMAGE_PIXELS = 16_000_000; // 16 MP

export interface InspectedImage {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  extension: "png" | "jpg" | "webp" | "gif";
  width: number;
  height: number;
}

export function inspectImageBuffer(buffer: Buffer): InspectedImage {
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, "EMPTY_FILE", "Uploaded image buffer is empty.");
  }
  if (buffer.length > MAX_MEDIA_BYTES) {
    throw new AppError(413, "MEDIA_TOO_LARGE", "Image exceeds the 10 MiB maximum limit.");
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR width/height at bytes 16..23
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    validateDimensions(width, height);
    return { mimeType: "image/png", extension: "png", width, height };
  }

  // GIF87a / GIF89a: 47 49 46 38 + width/height little-endian at bytes 6..9
  if (
    buffer.length >= 10 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38
  ) {
    const width = buffer.readUInt16LE(6);
    const height = buffer.readUInt16LE(8);
    validateDimensions(width, height);
    return { mimeType: "image/gif", extension: "gif", width, height };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 30 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buffer.toString("ascii", 12, 16);
    let width = 800;
    let height = 600;
    if (chunk === "VP8X" && buffer.length >= 30) {
      width = 1 + buffer.readUIntLE(24, 3);
      height = 1 + buffer.readUIntLE(27, 3);
    } else if (chunk === "VP8 " && buffer.length >= 30) {
      width = buffer.readUInt16LE(26) & 0x3fff;
      height = buffer.readUInt16LE(28) & 0x3fff;
    }
    validateDimensions(width, height);
    return { mimeType: "image/webp", extension: "webp", width, height };
  }

  // JPEG: FF D8 FF ... scan SOF markers for width/height
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const dims = parseJpegDimensions(buffer);
    validateDimensions(dims.width, dims.height);
    return { mimeType: "image/jpeg", extension: "jpg", width: dims.width, height: dims.height };
  }

  throw new AppError(
    415,
    "UNSUPPORTED_MEDIA_TYPE",
    "Unsupported binary file signature. Only real PNG, JPEG, WebP, or GIF images are accepted."
  );
}

function validateDimensions(width: number, height: number): void {
  if (width <= 0 || height <= 0) {
    throw new AppError(400, "INVALID_IMAGE_DIMENSIONS", "Image has invalid width or height.");
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new AppError(422, "IMAGE_PIXELS_EXCEEDED", "Image exceeds the 16 megapixel safety limit.");
  }
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    const len = buf.readUInt16BE(offset + 2);
    if (len < 2) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    offset += 2 + len;
  }
  return { width: 640, height: 480 };
}
