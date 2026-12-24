import type { Collaboration, Realtime, Operation, FileChange } from "../../domain/ideas/operations";
import type { ProjectRepository } from "../../domain/projects/projects";
import { OperationError } from "../../domain/workspaces/errors";
import type { WorkspaceAccess } from "../workspaces/access";

// 誰が、どのプロジェクトのアイデアを操作するか。
export type IdeaTarget = { userId: string; slug: string; projectId: string };

export class BoardDeleted extends Error {}

export function createIdeaService(
  repository: Collaboration,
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
        !await repository.ownsPersonal(workspace.id, userId))) {
      throw new OperationError("not-found", "ワークスペースが見つかりません。");
    }
    return { workspaceId: workspace.id, projectId, userId, role, personal: workspace.kind === "personal" };
  }

  async function boardScope(target: IdeaTarget, boardId: string, mode: "view" | "edit") {
    const scope = await open(target, mode);
    const key = [scope.workspaceId, scope.projectId, boardId, scope.personal ? target.userId : ""].join("/");
    return { ...scope, boardId, key };
  }

  return {
    async tree(target: IdeaTarget) {
      return repository.tree(await open(target, "view"));
    },
    async change(target: IdeaTarget, input: FileChange) {
      return repository.change(await open(target, "edit"), input);
    },
    async board(target: IdeaTarget, id: string) {
      return repository.board(await boardScope(target, id, "view"));
    },
    async apply(target: IdeaTarget, id: string, op: Operation) {
      const scope = await boardScope(target, id, "edit");
      const diff = await repository.apply(scope, op);
      realtime?.publish(scope.key);
      return diff;
    },
    async editing(target: IdeaTarget, id: string, tab: string, node: string | null) {
      const scope = await boardScope(target, id, "edit");
      await repository.contains(scope, node);
      realtime?.editing(scope.key, target.userId, tab, node);
    },
    async subscription(target: IdeaTarget, id: string, tab: string) {
      const first = await boardScope(target, id, "view");
      await repository.contains(first, null);
      return {
        editable: first.role !== "observer",
        join: (notify: () => void) => realtime?.join(first.key, target.userId, tab, notify),
        async read(since: number) {
          const scope = await boardScope(target, id, "view");
          if ((scope.role === "observer") !== (first.role === "observer") || scope.key !== first.key)
            throw new OperationError("forbidden", "権限が変更されました。");
          let revision: number;
          try {
            revision = await repository.contains(scope, null);
          } catch (error) {
            if (!(error instanceof OperationError) || error.kind !== "not-found") throw error;
            // プロジェクト自体が同時に消えた場合はアクセス喪失を優先する。
            await boardScope(target, id, "view");
            throw new BoardDeleted();
          }
          const events = await repository.history(scope, since);
          const resync = events.length ? events[0].revision !== since + 1 : revision > since;
          return { events, resync, presence: scope.personal ? [] : realtime?.list(scope.key) ?? [] };
        },
      };
    },
  };
}
