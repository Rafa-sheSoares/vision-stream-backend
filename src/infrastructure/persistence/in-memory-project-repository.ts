import { DEMO_USERS } from "../auth/jwt-service.js";
import type { PaginatedProjects, Project, ProjectListFilter, ProjectRepository } from "../../domain/projects/project.js";

export const DEMO_PROJECTS = {
  adminProject: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  analystProject: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  viewerProject: "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
};

export class InMemoryProjectRepository implements ProjectRepository {
  private readonly items = new Map<string, Project>();

  constructor(seedDefaults = true) {
    if (seedDefaults) {
      const now = new Date().toISOString();
      const seeds: Project[] = [
        {
          id: DEMO_PROJECTS.adminProject,
          ownerId: DEMO_USERS.adminId,
          name: "Smart Traffic Monitoring",
          description: "Vehicle and pedestrian object detection workspace",
          category: "Security & Mobility",
          createdAt: now,
          updatedAt: now
        },
        {
          id: DEMO_PROJECTS.analystProject,
          ownerId: DEMO_USERS.analystId,
          name: "Retail Vision Analytics",
          description: "Store camera image inspection pipeline",
          category: "Retail AI",
          createdAt: now,
          updatedAt: now
        },
        {
          id: DEMO_PROJECTS.viewerProject,
          ownerId: DEMO_USERS.viewerId,
          name: "Read-Only Audit Gallery",
          description: "Sample project for viewer RBAC testing",
          category: "Audit",
          createdAt: now,
          updatedAt: now
        }
      ];
      for (const p of seeds) this.items.set(p.id, p);
    }
  }

  async create(project: Project): Promise<Project> {
    this.items.set(project.id, project);
    return project;
  }

  async findByIdAndOwner(id: string, ownerId: string): Promise<Project | null> {
    const found = this.items.get(id);
    if (!found || found.ownerId !== ownerId) return null;
    return found;
  }

  async findByNameAndOwner(name: string, ownerId: string): Promise<Project | null> {
    const normalized = name.trim().toLowerCase();
    for (const p of this.items.values()) {
      if (p.ownerId === ownerId && p.name.toLowerCase() === normalized) return p;
    }
    return null;
  }

  async update(project: Project): Promise<Project> {
    this.items.set(project.id, project);
    return project;
  }

  async delete(id: string, ownerId: string): Promise<void> {
    const found = this.items.get(id);
    if (found && found.ownerId === ownerId) {
      this.items.delete(id);
    }
  }

  async list(filter: ProjectListFilter): Promise<PaginatedProjects> {
    let all = Array.from(this.items.values()).filter((p) => p.ownerId === filter.ownerId);

    if (filter.name) {
      const q = filter.name.toLowerCase();
      all = all.filter((p) => p.name.toLowerCase().includes(q));
    }
    if (filter.category) {
      const c = filter.category.toLowerCase();
      all = all.filter((p) => (p.category ?? "").toLowerCase() === c);
    }

    all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const totalItems = all.length;
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / filter.pageSize);
    const start = (filter.page - 1) * filter.pageSize;
    const items = all.slice(start, start + filter.pageSize);

    return {
      items,
      pagination: {
        page: filter.page,
        pageSize: filter.pageSize,
        totalItems,
        totalPages
      }
    };
  }
}
