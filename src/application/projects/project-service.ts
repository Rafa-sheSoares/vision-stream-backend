import { randomUUID } from "node:crypto";
import { AppError } from "../../domain/errors/app-error.js";
import {
  validateProjectFields,
  type PaginatedProjects,
  type Project,
  type ProjectRepository
} from "../../domain/projects/project.js";

export class ProjectService {
  constructor(
    private readonly repo: ProjectRepository,
    private readonly hasMediaInProject: (projectId: string) => Promise<boolean>
  ) {}

  async create(ownerId: string, payload: Record<string, unknown>): Promise<Project> {
    const validated = validateProjectFields({
      name: payload.name,
      description: payload.description,
      category: payload.category,
      requireName: true
    });

    const existing = await this.repo.findByNameAndOwner(validated.name!, ownerId);
    if (existing) {
      throw new AppError(409, "PROJECT_NAME_CONFLICT", "You already have a project with this name.");
    }

    const now = new Date().toISOString();
    const project: Project = {
      id: randomUUID(),
      ownerId,
      name: validated.name!,
      description: validated.description ?? null,
      category: validated.category ?? null,
      createdAt: now,
      updatedAt: now
    };

    return this.repo.create(project);
  }

  async getById(ownerId: string, projectId: string): Promise<Project> {
    const project = await this.repo.findByIdAndOwner(projectId, ownerId);
    if (!project) {
      throw new AppError(404, "PROJECT_NOT_FOUND", "Project not found.");
    }
    return project;
  }

  async list(
    ownerId: string,
    query: { name?: string; category?: string; page?: number; pageSize?: number }
  ): Promise<PaginatedProjects> {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    return this.repo.list({
      ownerId,
      name: query.name?.trim() || undefined,
      category: query.category?.trim() || undefined,
      page,
      pageSize
    });
  }

  async update(ownerId: string, projectId: string, payload: Record<string, unknown>): Promise<Project> {
    const current = await this.getById(ownerId, projectId);
    const validated = validateProjectFields({
      name: payload.name,
      description: payload.description,
      category: payload.category,
      requireName: false
    });

    if (validated.name && validated.name.toLowerCase() !== current.name.toLowerCase()) {
      const conflict = await this.repo.findByNameAndOwner(validated.name, ownerId);
      if (conflict && conflict.id !== projectId) {
        throw new AppError(409, "PROJECT_NAME_CONFLICT", "You already have a project with this name.");
      }
    }

    const updated: Project = {
      ...current,
      name: validated.name ?? current.name,
      description: validated.description !== undefined ? validated.description : current.description,
      category: validated.category !== undefined ? validated.category : current.category,
      updatedAt: new Date().toISOString()
    };

    return this.repo.update(updated);
  }

  async delete(ownerId: string, projectId: string): Promise<void> {
    await this.getById(ownerId, projectId);
    if (await this.hasMediaInProject(projectId)) {
      throw new AppError(409, "PROJECT_NOT_EMPTY", "Cannot delete a project that still contains media items.");
    }
    await this.repo.delete(projectId, ownerId);
  }
}
