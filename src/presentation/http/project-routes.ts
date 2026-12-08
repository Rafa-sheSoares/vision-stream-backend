import { Router, type RequestHandler } from "express";
import type { ProjectService } from "../../application/projects/project-service.js";
import { requirePermission } from "./auth-middleware.js";

export function createProjectRoutes(
  projects: ProjectService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", requirePermission("projects:read"), async (req, res, next) => {
    try {
      const list = await projects.list(req.auth!.sub, {
        name: typeof req.query.name === "string" ? req.query.name : undefined,
        category: typeof req.query.category === "string" ? req.query.category : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined
      });
      res.status(200).json(list);
    } catch (err) {
      next(err);
    }
  });

  router.post("/", requirePermission("projects:write"), async (req, res, next) => {
    try {
      const created = await projects.create(req.auth!.sub, (req.body ?? {}) as Record<string, unknown>);
      res.setHeader("Location", `/api/v1/projects/${created.id}`);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", requirePermission("projects:read"), async (req, res, next) => {
    try {
      const project = await projects.getById(req.auth!.sub, String(req.params.id));
      res.status(200).json(project);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", requirePermission("projects:write"), async (req, res, next) => {
    try {
      const updated = await projects.update(
        req.auth!.sub,
        String(req.params.id),
        (req.body ?? {}) as Record<string, unknown>
      );
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", requirePermission("projects:delete"), async (req, res, next) => {
    try {
      await projects.delete(req.auth!.sub, String(req.params.id));
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
