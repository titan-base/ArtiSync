import "server-only";
import { APIError } from "better-auth/api";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { member, organization, user } from "@/db/schema";
import { OperationError } from "../../domain/workspaces/errors";
import type { WorkspaceRepository } from "../../domain/workspaces/workspaces";
import { auth } from "../auth/auth";
import { ensurePersonalWorkspace } from "./personal-workspace";
import { createSlug, isUniqueViolation, withUniqueSlug } from "./slug";

export const workspaceFields = {
  id: organization.id, slug: organization.slug, name: organization.name, kind: organization.kind, iconId: organization.logo,
};
const membershipFields = { workspace: workspaceFields, memberId: member.id, userId: member.userId, role: member.role };

// プラグインが断った操作を、アプリのエラーに変える。想定外のエラーはそのまま投げる。
async function callPlugin<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof APIError) || error.statusCode >= 500) throw error;
    const denied = error.statusCode === 401 || error.statusCode === 403;
    throw new OperationError(denied ? "forbidden" : "conflict",
      denied ? "この操作を行う権限がありません。" : "操作を完了できませんでした。画面を更新して、もう一度お試しください。");
  }
}

// プラグインは owner の人数を数えてから別の処理で書き込む。2 人の owner が同時に抜けると
// owner がいなくなるため、同じワークスペースの変更を順番に行う。アプリは 1 プロセスで動かす前提。
const queues = new Map<string, Promise<unknown>>();

export const workspaces: WorkspaceRepository = {
  ensurePersonalWorkspace,

  async findMembership(userId, slug) {
    const [membership] = await db.select(membershipFields).from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(and(eq(member.userId, userId), eq(organization.slug, slug)));
    return membership;
  },

  async listMemberships(userId) {
    return db.select(membershipFields).from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(eq(member.userId, userId)).orderBy(asc(organization.name), asc(organization.id));
  },

  async listMembers(workspaceId) {
    return db.select({ id: member.id, userId: member.userId, name: user.name, email: user.email, role: member.role }).from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(eq(member.organizationId, workspaceId)).orderBy(asc(member.createdAt), asc(member.id));
  },

  async createTeam({ headers }, name) {
    // slug はプラグインのフックで作り直すが、必須の項目なので値を渡す。
    return callPlugin(() => withUniqueSlug(async () => {
      const { slug } = await auth.api.createOrganization({
        headers, body: { name, slug: createSlug(), keepCurrentActiveOrganization: true },
      });
      return { slug };
    }));
  },

  async renameTeam({ headers }, organizationId, name) {
    await callPlugin(() => auth.api.updateOrganization({ headers, body: { organizationId, data: { name } } }));
  },

  async deleteTeam({ headers }, organizationId) {
    await callPlugin(() => auth.api.deleteOrganization({ headers, body: { organizationId } }));
  },

  async changeRole({ headers }, organizationId, memberId, role) {
    await callPlugin(() => auth.api.updateMemberRole({ headers, body: { organizationId, memberId, role } }));
  },

  async removeMember({ headers }, organizationId, memberIdOrEmail) {
    await callPlugin(() => auth.api.removeMember({ headers, body: { organizationId, memberIdOrEmail } }));
  },

  async leave({ headers }, organizationId) {
    await callPlugin(() => auth.api.leaveOrganization({ headers, body: { organizationId } }));
  },

  async addMember(organizationId, userId, role) {
    const [existing] = await db.select({ id: member.id }).from(member)
      .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
    if (existing) return;
    try {
      await callPlugin(() => auth.api.addMember({ body: { organizationId, userId, role } }));
    } catch (error) {
      // 同じ人が同時に 2 回参加した場合は、先の 1 回で参加できている。
      if (!isUniqueViolation(error, "member_organization_user_idx")) throw error;
    }
  },

  async transferOwnership(workspaceId, fromMemberId, toMemberId) {
    return db.transaction(async (tx) => {
      const rows = await tx.select({ id: member.id, role: member.role }).from(member)
        .where(and(eq(member.organizationId, workspaceId), inArray(member.id, [fromMemberId, toMemberId])))
        .orderBy(asc(member.id)).for("update");
      if (rows.length !== 2 || rows.find((row) => row.id === fromMemberId)?.role !== "owner") return false;
      await tx.update(member).set({ role: "owner" }).where(eq(member.id, toMemberId));
      await tx.update(member).set({ role: "admin" }).where(eq(member.id, fromMemberId));
      return true;
    });
  },

  async exclusively(workspaceId, work) {
    const previous = queues.get(workspaceId) ?? Promise.resolve();
    const current = previous.then(work, work);
    const settled = current.then(() => undefined, () => undefined);
    queues.set(workspaceId, settled);
    try {
      return await current;
    } finally {
      if (queues.get(workspaceId) === settled) queues.delete(workspaceId);
    }
  },
};
