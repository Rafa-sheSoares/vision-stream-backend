import { Router, type RequestHandler } from "express";
import { AppError } from "../../domain/errors/app-error.js";
import type { MediaService } from "../../application/media/media-service.js";
import { requirePermission } from "./auth-middleware.js";
import { parseMultipartRequest } from "./multipart-parser.js";

export function createMediaRoutes(media: MediaService, requireAuth: RequestHandler): Router {
  const router = Router();
  router.use(requireAuth);

  router.post("/", requirePermission("media:upload"), async (req, res, next) => {
    try {
      const parsed = await parseMultipartRequest(req);
      const projectId = parsed.fields.projectId;
      if (!projectId) {
        throw new AppError(400, "MISSING_PROJECT_ID", "Multipart field 'projectId' is required.");
      }
      if (!parsed.file) {
        throw new AppError(400, "MISSING_FILE", "Multipart binary field 'file' is required.");
      }

      const correlationId = String(res.getHeader("x-correlation-id") ?? "");
      const accepted = await media.uploadMedia({
        ownerId: req.auth!.sub,
        projectId,
        fileName: parsed.file.fileName,
        fileBuffer: parsed.file.content,
        correlationId
      });

      res.setHeader("Location", accepted.statusUrl);
      res.status(202).json(accepted);
    } catch (err) {
      next(err);
    }
  });

  router.post("/sample", requirePermission("media:upload"), async (req, res, next) => {
    try {
      const { projectId, theme } = (req.body ?? {}) as Record<string, unknown>;
      if (typeof projectId !== "string" || !projectId.trim()) {
        throw new AppError(400, "MISSING_PROJECT_ID", "JSON field 'projectId' is required.");
      }
      const chosenTheme = theme === "retail" ? "retail" : "traffic";
      const correlationId = String(res.getHeader("x-correlation-id") ?? "");
      const accepted = await media.uploadSampleScene({
        ownerId: req.auth!.sub,
        projectId: projectId.trim(),
        theme: chosenTheme,
        correlationId
      });

      res.setHeader("Location", accepted.statusUrl);
      res.status(202).json(accepted);
    } catch (err) {
      next(err);
    }
  });

  router.get("/", requirePermission("media:read"), async (req, res, next) => {
    try {
      const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
      const items = await media.listProjections(req.auth!.sub, projectId);
      res.status(200).json({ items, total: items.length });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", requirePermission("media:read"), async (req, res, next) => {
    try {
      const projection = await media.getProjection(req.auth!.sub, String(req.params.id));
      res.status(200).json(projection);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/reprocess", requirePermission("media:reprocess"), async (req, res, next) => {
    try {
      const correlationId = String(res.getHeader("x-correlation-id") ?? "");
      const accepted = await media.reprocessMedia(req.auth!.sub, String(req.params.id), correlationId);
      res.status(202).json(accepted);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/original", requirePermission("media:read"), async (req, res, next) => {
    try {
      const asset = await media.getOriginalAsset(req.auth!.sub, String(req.params.id));
      res.setHeader("Content-Type", asset.mimeType);
      res.setHeader("Cache-Control", "private, max-age=300");
      res.setHeader("X-Cache", asset.cacheStatus);
      res.status(200).send(asset.content);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/svg", requirePermission("media:read"), async (req, res, next) => {
    try {
      const asset = await media.getAnnotatedSvgAsset(req.auth!.sub, String(req.params.id));
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=300");
      res.setHeader("X-Cache", asset.cacheStatus);
      res.status(200).send(asset.content);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
