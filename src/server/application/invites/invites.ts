import { createHash, randomBytes } from "node:crypto";
import { canUseInvite, inviteExpiry, isInviteActive, type InviteDuration, type InviteRepository, type InviteTokenCipher, type InviteUser } from "../../domain/invites/invites";
import { OperationError } from "../../domain/workspaces/errors";
import { canAssignRole, type WorkspaceRepository, type WorkspaceRole } from "../../domain/workspaces/workspaces";
import type { WorkspaceAccess } from "../workspaces/access";

export { inviteDurations } from "../../domain/invites/invites";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function createInviteService({ repository, workspaces, cipher, access, now = () => new Date() }: {
  repository: InviteRepository;
  workspaces: Pick<WorkspaceRepository, "findMembership" | "addMember" | "exclusively">;
  cipher: InviteTokenCipher;
  access: WorkspaceAccess;
  now?: () => Date;
}) {
  const find = (token: string) => repository.findByTokenHash(hashToken(token));
  type Invite = Awaited<ReturnType<typeof find>>;

  function requireActive(invite: Invite) {
    if (!invite || !isInviteActive(invite.link, now())) {
      throw new OperationError("not-found", "この招待リンクは使えません。期限が切れたか、取り消されています。");
    }
    return invite;
  }

  // すでに参加・申請した人の状態。使い終わったリンクを開き直した人にも伝えるため、リンクの期限や取り消しより先に確かめる。
  async function findProgress({ link, workspace }: NonNullable<Invite>, user: InviteUser) {
    if (await workspaces.findMembership(user.id, workspace.slug)) return "member";
    if (link.email === null && await repository.hasRequest(workspace.id, user.id)) return "pending";
  }

  return {
    async create(userId: string, slug: string, { email, duration }: { email?: string; duration: InviteDuration }) {
      const { workspace } = await access.manageTeam(userId, slug);
      const token = randomBytes(32).toString("base64url");
      const tokenEncrypted = await cipher.encrypt(token);
      const link = await workspaces.exclusively(workspace.id, async () => {
        // 外された人が、リンクの取り消しのあとに自分宛てのリンクを作って戻れないようにする。
        await access.manageTeam(userId, slug);
        return repository.create(workspace.id, {
          tokenHash: hashToken(token),
          tokenEncrypted,
          email: email?.toLowerCase() ?? null,
          expiresAt: inviteExpiry(duration, now()),
        });
      });
      return { ...link, token };
    },

    async list(userId: string, slug: string) {
      const { workspace } = await access.manageTeam(userId, slug);
      const links = await repository.list(workspace.id);
      return links.map((link) => ({ ...link, active: isInviteActive(link, now()) }));
    },

    // もう一度コピーするためにトークンを復号する。
    async revealToken(userId: string, slug: string, id: string) {
      const { workspace } = await access.manageTeam(userId, slug);
      const encrypted = await repository.findEncryptedToken(workspace.id, id);
      if (!encrypted) throw new OperationError("not-found", "招待リンクが見つかりません。");
      const token = await cipher.decrypt(encrypted);
      if (!token) throw new OperationError("conflict", "このリンクはもう一度コピーできません。新しいリンクを作ってください。");
      return token;
    },

    async revoke(userId: string, slug: string, id: string) {
      const { workspace } = await access.manageTeam(userId, slug);
      if (!(await repository.revoke(workspace.id, id))) throw new OperationError("not-found", "招待リンクが見つかりません。");
    },

    async listRequests(userId: string, slug: string) {
      const { workspace } = await access.manageTeam(userId, slug);
      return repository.listRequests(workspace.id);
    },

    async approveRequest(userId: string, slug: string, id: string, role: WorkspaceRole) {
      const { workspace } = await access.manageTeam(userId, slug);
      // 承認と却下が重なったときに、却下した人を参加させない。
      await workspaces.exclusively(workspace.id, async () => {
        // 順番を待つ間に、承認する人が降格されたり外されたりしていることがある。
        const { role: actorRole } = await access.manageTeam(userId, slug);
        if (!canAssignRole(actorRole, role)) throw new OperationError("forbidden", "owner として迎えられるのは owner だけです。");
        const request = await repository.findRequest(workspace.id, id);
        if (!request) throw new OperationError("not-found", "参加申請が見つかりません。");
        await workspaces.addMember(workspace.id, request.userId, role);
        // 本人宛てのリンクも使い終わったものとして残さない。途中で失敗したら承認し直せるよう、申請は最後に消す。
        await repository.revokeAddressed(workspace.id, request.email.toLowerCase());
        await repository.deleteRequest(workspace.id, request.userId);
      });
    },

    async rejectRequest(userId: string, slug: string, id: string) {
      const { workspace } = await access.manageTeam(userId, slug);
      await workspaces.exclusively(workspace.id, async () => {
        // 承認と同じく、順番を待つ間に権限を失った人には却下させない。
        await access.manageTeam(userId, slug);
        const request = await repository.findRequest(workspace.id, id);
        if (!request) throw new OperationError("not-found", "参加申請が見つかりません。");
        await repository.deleteRequest(workspace.id, request.userId);
      });
    },

    // 招待画面に出す内容。未ログインの人にも見せるので、チーム名と承認の要否だけを返す。
    async preview(token: string, user?: InviteUser) {
      const invite = await find(token);
      if (!invite) return { status: "invalid" as const };
      const { link, workspace } = invite;
      const details = { workspaceName: workspace.name, requiresApproval: link.email === null };
      const progress = user && await findProgress(invite, user);
      if (progress === "member") return { status: "member" as const, slug: workspace.slug };
      if (progress === "pending") return { status: "pending" as const, ...details };
      if (!isInviteActive(link, now())) return { status: "invalid" as const };
      if (!user) return { status: "signed-out" as const, ...details };
      if (!canUseInvite(link, user)) return { status: "wrong-account" as const, ...details };
      return { status: "ready" as const, ...details };
    },

    async accept(token: string, user: InviteUser) {
      const invite = await find(token);
      const progress = invite && await findProgress(invite, user);
      // すでにメンバーの人のロールは変えない。
      if (invite && progress === "member") return { status: "joined" as const, slug: invite.workspace.slug };
      if (progress === "pending") return { status: "pending" as const };
      const { link, workspace } = requireActive(invite);
      if (!canUseInvite(link, user)) throw new OperationError("forbidden", "このアカウントでは参加できません。");
      const { email } = link;
      if (email === null) {
        await repository.createRequest(workspace.id, user.id);
        return { status: "pending" as const };
      }
      await workspaces.exclusively(workspace.id, async () => {
        // 同時に 2 回開いた場合は、先の 1 回で参加できている。
        if (await workspaces.findMembership(user.id, workspace.slug)) return;
        // 順番を待つ間に、リンクが取り消されていることがある。
        requireActive(await find(token));
        await workspaces.addMember(workspace.id, user.id, "member");
        await repository.deleteRequest(workspace.id, user.id);
        // 外されたあとに同じリンクで戻れないよう、使い終わったリンクを残さない。
        await repository.revokeAddressed(workspace.id, email.toLowerCase());
      });
      return { status: "joined" as const, slug: workspace.slug };
    },
  };
}

export type InviteService = ReturnType<typeof createInviteService>;
