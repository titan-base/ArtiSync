import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { ideaProjects as projects } from "@/db/schema";
import type { Projects } from "../../domain/ideas/projects";

const owned = (owner: string, id: string) =>
  and(eq(projects.owner, owner), eq(projects.id, id));

export const personalProjects: Projects = {
  list(owner) {
    return db.select({ id: projects.id, name: projects.name }).from(projects)
      .where(eq(projects.owner, owner)).orderBy(projects.name);
  },
  async create(owner, name) {
    const [row] = await db.insert(projects).values({ owner, name }).returning({ id: projects.id });
    return row.id;
  },
  async find(owner, id) {
    return (await db.select().from(projects).where(owned(owner, id)))[0];
  },
  async update(owner, id, input) {
    const result = await db.update(projects).set({ ...input, revision: input.revision + 1 })
      .where(and(owned(owner, id), eq(projects.revision, input.revision)))
      .returning({ id: projects.id });
    return result.length === 1;
  },
};
