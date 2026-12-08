import { deflateSync } from "node:zlib";

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function createSamplePngBuffer(width = 480, height = 300, theme: "traffic" | "retail" = "traffic"): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      const nx = x / width;
      const ny = y / height;

      let r = theme === "traffic" ? Math.round(18 + 35 * ny) : Math.round(28 + 45 * nx);
      let g = theme === "traffic" ? Math.round(32 + 65 * nx) : Math.round(24 + 55 * ny);
      let b = theme === "traffic" ? Math.round(58 + 90 * (1 - ny)) : Math.round(64 + 80 * nx);

      // Draw stylized geometric silhouettes (road/blocks) so the preview looks crisp
      if (ny > 0.68) {
        r = 38;
        g = 44;
        b = 56;
      }
      if (nx > 0.18 && nx < 0.44 && ny > 0.36 && ny < 0.76) {
        r = theme === "traffic" ? 56 : 78;
        g = theme === "traffic" ? 132 : 112;
        b = theme === "traffic" ? 196 : 168;
      }
      if (nx > 0.56 && nx < 0.82 && ny > 0.42 && ny < 0.78) {
        r = theme === "traffic" ? 44 : 168;
        g = theme === "traffic" ? 158 : 96;
        b = theme === "traffic" ? 128 : 132;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }

  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}
