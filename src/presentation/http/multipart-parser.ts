import type { IncomingMessage } from "node:http";
import { AppError } from "../../domain/errors/app-error.js";
import { MAX_MEDIA_BYTES } from "../../infrastructure/media/binary-image-inspector.js";

export interface ParsedMultipart {
  fields: Record<string, string>;
  file?: {
    fieldName: string;
    fileName: string;
    contentType: string;
    content: Buffer;
  };
}

export async function parseMultipartRequest(req: IncomingMessage): Promise<ParsedMultipart> {
  const contentType = req.headers["content-type"] ?? "";
  const match = /multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!match) {
    throw new AppError(415, "MULTIPART_REQUIRED", "Content-Type must be multipart/form-data.");
  }
  const boundary = match[1] || match[2];

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_MEDIA_BYTES + 64 * 1024) {
      throw new AppError(413, "MEDIA_TOO_LARGE", "Upload payload exceeds the 10 MiB limit.");
    }
    chunks.push(buf);
  }

  const rawBody = Buffer.concat(chunks);
  const delimiter = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from("\r\n\r\n");

  const fields: Record<string, string> = {};
  let uploadedFile: ParsedMultipart["file"];

  let pos = rawBody.indexOf(delimiter);
  while (pos !== -1) {
    const partStart = pos + delimiter.length;
    if (rawBody.subarray(partStart, partStart + 2).equals(Buffer.from("--"))) {
      break; // closing boundary
    }
    const afterCrlf = rawBody.subarray(partStart, partStart + 2).equals(Buffer.from("\r\n"))
      ? partStart + 2
      : partStart;

    const nextBoundary = rawBody.indexOf(delimiter, afterCrlf);
    if (nextBoundary === -1) break;

    // Trim trailing \r\n before next boundary
    const partEnd =
      rawBody[nextBoundary - 2] === 0x0d && rawBody[nextBoundary - 1] === 0x0a
        ? nextBoundary - 2
        : nextBoundary;

    const partBuf = rawBody.subarray(afterCrlf, partEnd);
    const sepIdx = partBuf.indexOf(headerSep);
    if (sepIdx !== -1) {
      const rawHeaders = partBuf.subarray(0, sepIdx).toString("utf8");
      const content = partBuf.subarray(sepIdx + 4);

      const dispMatch = /name="([^"]+)"(?:;\s*filename="([^"]*)")?/i.exec(rawHeaders);
      if (dispMatch) {
        const fieldName = dispMatch[1];
        const fileName = dispMatch[2];
        if (fileName !== undefined) {
          const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(rawHeaders);
          uploadedFile = {
            fieldName,
            fileName: fileName || "upload.bin",
            contentType: typeMatch ? typeMatch[1].trim() : "application/octet-stream",
            content
          };
        } else {
          fields[fieldName] = content.toString("utf8").trim();
        }
      }
    }

    pos = nextBoundary;
  }

  return { fields, file: uploadedFile };
}
