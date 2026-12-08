import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

export const CORRELATION_HEADER = "x-correlation-id";

export const correlationMiddleware: RequestHandler = (req, res, next) => {
  const incoming = req.header(CORRELATION_HEADER);
  const correlationId =
    incoming && /^[a-zA-Z0-9._-]{1,128}$/.test(incoming) ? incoming : randomUUID();

  res.locals.correlationId = correlationId;
  res.setHeader(CORRELATION_HEADER, correlationId);
  next();
};
