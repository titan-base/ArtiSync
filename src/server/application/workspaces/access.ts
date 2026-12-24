import { OperationError } from "../../domain/workspaces/errors";
import { canEditContent, canManageTeam, type WorkspaceMembership, type WorkspaceRepository, type WorkspaceRole } from "../../domain/workspaces/workspaces";

const notFound = "ワークスペースが見つかりません。";

// メンバーかどうかと、そのロールで操作してよいかを確かめる。すべてのユースケースがここを通る。
export function createWorkspaceAccess(repository: Pick<WorkspaceRepository, "findMembership">) {
  // メンバーでない人には、ワークスペースがあることも知らせない。
  async function view(userId: string, slug: string) {
    const membership = await repository.findMembership(userId, slug);
    if (!membership) throw new OperationError("not-found", notFound);
    return membership;
  }

  async function require(userId: string, slug: string, allowed: (role: WorkspaceRole) => boolean): Promise<WorkspaceMembership> {
    const membership = await view(userId, slug);
    if (!allowed(membership.role)) throw new OperationError("forbidden", "この操作を行う権限がありません。");
    return membership;
  }

  return {
    view,
    require,
    edit: (userId: string, slug: string) => require(userId, slug, canEditContent),
    // 個人用ワークスペースでは、チームの管理や招待をできないようにする。
    async manageTeam(userId: string, slug: string, allowed: (role: WorkspaceRole) => boolean = canManageTeam) {
      const membership = await require(userId, slug, allowed);
      if (membership.workspace.kind !== "team") {
        throw new OperationError("conflict", "個人用ワークスペースではこの操作を行えません。");
      }
      return membership;
    },
  };
}

export type WorkspaceAccess = ReturnType<typeof createWorkspaceAccess>;
