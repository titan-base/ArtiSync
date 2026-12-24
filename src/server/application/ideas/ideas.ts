import type { Collaboration, Realtime, Operation, FileChange } from "../../domain/ideas/operations";
import { stampAuthors, type IdeaRepository, type IdeaState, type SaveIdeaInput, type SaveIdeaResult } from "../../domain/ideas/ideas";
import type { ProjectRepository } from "../../domain/projects/projects";
import { OperationError } from "../../domain/workspaces/errors";
import type { WorkspaceAccess } from "../workspaces/access";

// 誰が、どのプロジェクトのアイデアを操作するか。
export type IdeaTarget = { userId: string; slug: string; projectId: string };

export class BoardDeleted extends Error {}

export function createIdeaService(
  repository: IdeaRepository | Collaboration,
  access: Pick<WorkspaceAccess, "view" | "edit">,
  projects: Pick<ProjectRepository, "find">,
  realtime?: Realtime,
) {
  async function open({ userId, slug, projectId }: IdeaTarget, permission: "view" | "edit") {
    const { workspace, role } = await access[permission](userId, slug);
    if (!(await projects.find(workspace.id, projectId))) {
      throw new OperationError("not-found", "プロジェクトが見つかりません。");
    }
    if (workspace.kind === "personal" && (role !== "owner" ||
        ("tree" in repository && !await repository.ownsPersonal(workspace.id, userId)))) {
      throw new OperationError("not-found", "ワークスペースが見つかりません。");
    }
    return { workspaceId: workspace.id, projectId, userId, role, personal: workspace.kind === "personal" };
  }

  function store() {
    if (!("tree" in repository)) throw new OperationError("not-found", "共同編集を利用できません。");
    return repository;
  }
  async function boardScope(target: IdeaTarget, boardId: string, mode: "view" | "edit") {
    const scope = await open(target, mode);
    const key = [scope.workspaceId, scope.projectId, boardId, scope.personal ? target.userId : ""].join("/");
    return { ...scope, boardId, key };
  }

  return {
    legacy: "save" in repository,
    async tree(target: IdeaTarget) {
      return store().tree(await open(target, "view"));
    },
    async change(target: IdeaTarget, input: FileChange) {
      return store().change(await open(target, "edit"), input);
    },
    async board(target: IdeaTarget, id: string) {
      return store().board(await boardScope(target, id, "view"));
    },
    async apply(target: IdeaTarget, id: string, op: Operation) {
      const scope = await boardScope(target, id, "edit");
      const diff = await store().apply(scope, op);
      realtime?.publish(scope.key);
      return diff;
    },
    async editing(target: IdeaTarget, id: string, tab: string, node: string | null) {
      const scope = await boardScope(target, id, "edit");
      await store().contains(scope, node);
      realtime?.editing(scope.key, target.userId, tab, node);
    },
    async subscription(target: IdeaTarget, id: string, tab: string) {
      const first = await boardScope(target, id, "view");
      await store().contains(first, null);
      return {
        editable: first.role !== "observer",
        join: (notify: () => void) => realtime?.join(first.key, target.userId, tab, notify),
        async read(since: number) {
          const scope = await boardScope(target, id, "view");
          if ((scope.role === "observer") !== (first.role === "observer") || scope.key !== first.key)
            throw new OperationError("forbidden", "権限が変更されました。");
          try {
            await store().contains(scope, null);
          } catch (error) {
            if (!(error instanceof OperationError) || error.kind !== "not-found") throw error;
            // プロジェクト自体が同時に消えた場合はアクセス喪失を優先する。
            await boardScope(target, id, "view");
            throw new BoardDeleted();
          }
          const events = await store().history(scope, since);
          return { events, presence: scope.personal ? [] : realtime?.list(scope.key) ?? [] };
        },
      };
    },
    async get(target: IdeaTarget): Promise<IdeaState> {
      const scope = await open(target, "view");
      if (!("find" in repository)) return { ...await repository.tree(scope), revision: 0 };
      const found = await repository.find(scope);
      return found ? { files: found.files, revision: found.revision } : { files: [], revision: 0 };
    },

    async save(target: IdeaTarget, input: SaveIdeaInput): Promise<SaveIdeaResult> {
      const scope = await open(target, "edit");
      if (!("save" in repository)) throw new OperationError("not-found", "旧保存形式は使用できません。");
      return repository.save(scope, input, (current) =>
        stampAuthors(current?.files ?? [], input.files, target.userId));
    },
  };
}
