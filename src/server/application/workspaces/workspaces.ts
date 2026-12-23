import type { ImageRepository, ImageStorage } from "../../domain/images/images";
import type { InviteRepository } from "../../domain/invites/invites";
import { OperationError } from "../../domain/workspaces/errors";
import { canAssignRole, canManageMember, canManageTeam, isLastOwner, isOwner, type Actor, type WorkspaceRepository, type WorkspaceRole } from "../../domain/workspaces/workspaces";
import type { WorkspaceAccess } from "./access";

export { OperationError, type OperationErrorKind } from "../../domain/workspaces/errors";
export { workspaceRoles, type Actor } from "../../domain/workspaces/workspaces";

export function createWorkspaceService({ repository, access, invites, images, storage }: {
  repository: WorkspaceRepository;
  access: WorkspaceAccess;
  invites: Pick<InviteRepository, "countRequests" | "revokeAddressed">;
  images: Pick<ImageRepository, "listIds">;
  storage: Pick<ImageStorage, "remove">;
}) {
  async function findMember(workspaceId: string, memberId: string) {
    const members = await repository.listMembers(workspaceId);
    const target = members.find((member) => member.id === memberId);
    if (!target) throw new OperationError("not-found", "メンバーが見つかりません。");
    return { members, target };
  }

  return {
    // 個人用を先頭に、その下にチームを並べる。
    async list(userId: string) {
      let memberships = await repository.listMemberships(userId);
      if (!memberships.some(({ workspace }) => workspace.kind === "personal")) {
        await repository.ensurePersonalWorkspace(userId);
        memberships = await repository.listMemberships(userId);
      }
      const managed = memberships.filter(({ workspace, role }) => workspace.kind === "team" && canManageTeam(role));
      const counts = await invites.countRequests(managed.map(({ workspace }) => workspace.id));
      return memberships.map(({ workspace, role }) => ({ ...workspace, role, joinRequestCount: counts.get(workspace.id) ?? 0 }))
        .sort((a, b) => Number(b.kind === "personal") - Number(a.kind === "personal"));
    },

    async get(userId: string, slug: string) {
      const { workspace, role, memberId } = await access.view(userId, slug);
      return { ...workspace, role, memberId };
    },

    // メールアドレスは、メンバーを管理する人にだけ見せる。
    async listMembers(userId: string, slug: string) {
      const { workspace, role } = await access.view(userId, slug);
      const members = await repository.listMembers(workspace.id);
      return members.map(({ email, ...member }) => ({ ...member, email: canManageTeam(role) ? email : undefined }));
    },

    createTeam: (actor: Actor, name: string) => repository.createTeam(actor, name),

    async renameTeam(actor: Actor, slug: string, name: string) {
      const { workspace } = await access.manageTeam(actor.userId, slug);
      await repository.renameTeam(actor, workspace.id, name);
    },

    async deleteTeam(actor: Actor, slug: string, confirmation: string) {
      const { workspace: { id: workspaceId } } = await access.manageTeam(actor.userId, slug, isOwner);
      // 画像の一覧を取ってから消すまでの間に、新しいアイコンが保存されないようにする。
      const imageIds = await repository.exclusively(workspaceId, async () => {
        const { workspace } = await access.manageTeam(actor.userId, slug, isOwner);
        if (confirmation !== workspace.name) throw new OperationError("invalid", "チーム名が一致しません。");
        const ids = await images.listIds(workspaceId);
        await repository.deleteTeam(actor, workspaceId);
        return ids;
      });
      // 行はもう消えているので、ファイルを消せなくても削除は成功として扱う。
      for (const id of imageIds) {
        await storage.remove(id).catch((error: unknown) => console.error("Failed to remove a team image", error));
      }
    },

    async changeRole(actor: Actor, slug: string, memberId: string, next: WorkspaceRole) {
      const { workspace } = await access.manageTeam(actor.userId, slug);
      await repository.exclusively(workspace.id, async () => {
        const { role } = await access.manageTeam(actor.userId, slug);
        const { members, target } = await findMember(workspace.id, memberId);
        if (!canManageMember(role, target.role) || !canAssignRole(role, next)) {
          throw new OperationError("forbidden", "owner のロールは owner だけが変更できます。");
        }
        if (target.role === next) return;
        if (isLastOwner(members, memberId)) {
          throw new OperationError("conflict", "最後の owner は降格できません。先にほかのメンバーを owner にしてください。");
        }
        await repository.changeRole(actor, workspace.id, memberId, next);
      });
    },

    async removeMember(actor: Actor, slug: string, memberId: string) {
      const { workspace } = await access.manageTeam(actor.userId, slug);
      await repository.exclusively(workspace.id, async () => {
        const { role } = await access.manageTeam(actor.userId, slug);
        const { members, target } = await findMember(workspace.id, memberId);
        if (!canManageMember(role, target.role)) throw new OperationError("forbidden", "owner を外せるのは owner だけです。");
        if (isLastOwner(members, memberId)) throw new OperationError("conflict", "最後の owner は外せません。");
        // 本人宛てのリンクが残っていると、承認なしで戻れてしまう。
        await invites.revokeAddressed(workspace.id, target.email.toLowerCase());
        await repository.removeMember(actor, workspace.id, memberId);
      });
    },

    async leave(actor: Actor, slug: string) {
      const { workspace, memberId } = await access.manageTeam(actor.userId, slug, () => true);
      await repository.exclusively(workspace.id, async () => {
        const { members, target } = await findMember(workspace.id, memberId);
        if (isLastOwner(members, memberId)) {
          throw new OperationError("conflict", "最後の owner は抜けられません。先に owner の権利を譲ってください。");
        }
        // observer に下げられた人が、抜けて入り直して member に戻れないようにする。
        await invites.revokeAddressed(workspace.id, target.email.toLowerCase());
        await repository.leave(actor, workspace.id);
      });
    },

    async transferOwnership(actor: Actor, slug: string, memberId: string) {
      const { workspace, memberId: ownMemberId } = await access.manageTeam(actor.userId, slug, isOwner);
      if (memberId === ownMemberId) throw new OperationError("invalid", "自分以外のメンバーを選んでください。");
      await repository.exclusively(workspace.id, async () => {
        if (!(await repository.transferOwnership(workspace.id, ownMemberId, memberId))) {
          throw new OperationError("conflict", "owner の権利を譲れませんでした。メンバーの一覧を更新してください。");
        }
      });
    },
  };
}

export type WorkspaceService = ReturnType<typeof createWorkspaceService>;
