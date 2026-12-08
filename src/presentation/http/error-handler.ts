import type { ErrorRequestHandler, RequestHandler } from "express";
import type winston from "winston";
import { AppError } from "../../domain/errors/app-error.js";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({
    error: {
      code: "ROUTE_NOT_FOUND",
      message: "The requested endpoint does not exist."
    }
  });
};

export function createErrorHandler(logger: winston.Logger): ErrorRequestHandler {
  return (err, _req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const correlationId = res.locals.correlationId as string | undefined;

    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {})
        }
      });
      return;
    }

    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).json({
        error: {
          code: "INVALID_JSON",
          message: "Request body contains malformed JSON."
        }
      });
      return;
    }

    logger.error("Unhandled request error", {
      correlationId,
      errorName: err instanceof Error ? err.name : "UnknownError"
    });

    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected internal error occurred."
      }
    });
  };
}
