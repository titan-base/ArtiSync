import type { Projects, Save } from "../../domain/ideas/projects";

export type SaveResult = "saved" | "not-found" | "conflict";

export function createIdeaService(repo: Projects) {
  return {
    list: repo.list,
    create: repo.create,
    find: repo.find,
    async save(owner: string, id: string, input: Save): Promise<SaveResult> {
      if (await repo.update(owner, id, input)) return "saved";
      const latest = await repo.find(owner, id);
      if (!latest) return "not-found";
      return latest.operation === input.operation && latest.revision === input.revision + 1
        ? "saved" : "conflict";
    },
  };
}
