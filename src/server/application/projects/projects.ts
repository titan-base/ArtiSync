import type { ProjectRepository } from "../../domain/projects/projects";
import { OperationError } from "../../domain/workspaces/errors";
import { canManageTeam } from "../../domain/workspaces/workspaces";
import type { WorkspaceAccess } from "../workspaces/access";

const missing = () => new OperationError("not-found", "プロジェクトが見つかりません。");

export function createProjectService(repository: ProjectRepository, access: WorkspaceAccess) {
  return {
    async list(userId: string, slug: string) {
      const { workspace } = await access.view(userId, slug);
      return repository.list(workspace.id);
    },

    async create(userId: string, slug: string, name: string) {
      const { workspace } = await access.edit(userId, slug);
      return repository.create(workspace.id, name);
    },

    async rename(userId: string, slug: string, id: string, name: string) {
      const { workspace } = await access.edit(userId, slug);
      const project = await repository.rename(workspace.id, id, name);
      if (!project) throw missing();
      return project;
    },

    // 中の文書・フォルダもまとめて消え、戻せない。
    async remove(userId: string, slug: string, id: string, confirmation: string) {
      const { workspace } = await access.require(userId, slug, canManageTeam);
      const project = await repository.find(workspace.id, id);
      if (!project) throw missing();
      if (confirmation !== project.name) throw new OperationError("invalid", "プロジェクト名が一致しません。");
      if (!(await repository.remove(workspace.id, id))) throw missing();
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
