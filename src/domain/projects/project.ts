import { AppError } from "../errors/app-error.js";

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  description: string | null;
  category: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListFilter {
  ownerId: string;
  name?: string;
  category?: string;
  page: number;
  pageSize: number;
}

export interface PaginatedProjects {
  items: Project[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface ProjectRepository {
  create(project: Project): Promise<Project>;
  findByIdAndOwner(id: string, ownerId: string): Promise<Project | null>;
  findByNameAndOwner(name: string, ownerId: string): Promise<Project | null>;
  update(project: Project): Promise<Project>;
  delete(id: string, ownerId: string): Promise<void>;
  list(filter: ProjectListFilter): Promise<PaginatedProjects>;
}

export function validateProjectFields(input: {
  name?: unknown;
  description?: unknown;
  category?: unknown;
  requireName: boolean;
}): { name?: string; description?: string | null; category?: string | null } {
  const result: { name?: string; description?: string | null; category?: string | null } = {};

  if (input.name !== undefined || input.requireName) {
    if (typeof input.name !== "string") {
      throw new AppError(400, "INVALID_PROJECT_NAME", "Project name must be a string between 1 and 120 characters.");
    }
    const trimmed = input.name.trim();
    if (trimmed.length < 1 || trimmed.length > 120) {
      throw new AppError(400, "INVALID_PROJECT_NAME", "Project name must be between 1 and 120 characters.");
    }
    result.name = trimmed;
  }

  if (input.description !== undefined) {
    if (input.description === null) {
      result.description = null;
    } else if (typeof input.description === "string" && input.description.length <= 1000) {
      result.description = input.description.trim() || null;
    } else {
      throw new AppError(400, "INVALID_DESCRIPTION", "Description must be null or a string up to 1000 characters.");
    }
  }

  if (input.category !== undefined) {
    if (input.category === null) {
      result.category = null;
    } else if (typeof input.category === "string") {
      const cat = input.category.trim();
      if (cat.length === 0) {
        result.category = null;
      } else if (cat.length <= 60) {
        result.category = cat;
      } else {
        throw new AppError(400, "INVALID_CATEGORY", "Category must be up to 60 characters.");
      }
    } else {
      throw new AppError(400, "INVALID_CATEGORY", "Category must be null or a string up to 60 characters.");
    }
  }

  return result;
}
