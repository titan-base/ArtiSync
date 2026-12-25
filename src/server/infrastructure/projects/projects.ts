import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { organization, projects } from "@/db/schema";
import type { ProjectRepository } from "../../domain/projects/projects";

const projectFields = { id: projects.id, name: projects.name, position: projects.position };
const scope = (workspaceId: string, id: string) => and(eq(projects.workspaceId, workspaceId), eq(projects.id, id));

export const projectRepository: ProjectRepository = {
  async list(workspaceId) {
    return db.select(projectFields).from(projects).where(eq(projects.workspaceId, workspaceId))
      .orderBy(asc(projects.position), asc(projects.name), asc(projects.id));
  },

  async find(workspaceId, id) {
    // URL から渡された ID は UUID とは限らない。
    if (!z.uuid().safeParse(id).success) return undefined;
    const [project] = await db.select(projectFields).from(projects).where(scope(workspaceId, id));
    return project;
  },

  async create(workspaceId, name) {
    return db.transaction(async (tx) => {
      await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, workspaceId)).for("no key update");
      const [{ position }] = await tx.select({ position: sql<number>`coalesce(max(${projects.position}), -1) + 1` })
        .from(projects).where(eq(projects.workspaceId, workspaceId));
      const [project] = await tx.insert(projects).values({ workspaceId, name, position }).returning(projectFields);
      return project;
    });
  },

  async rename(workspaceId, id, name) {
    const [project] = await db.update(projects).set({ name }).where(scope(workspaceId, id)).returning(projectFields);
    return project;
  },

  async remove(workspaceId, id) {
    const removed = await db.delete(projects).where(scope(workspaceId, id)).returning({ id: projects.id });
    return removed.length > 0;
  },
};
