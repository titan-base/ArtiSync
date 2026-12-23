import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { inviteLinks, joinRequests, organization, user } from "@/db/schema";
import type { InviteRepository } from "../../domain/invites/invites";
import { workspaceFields } from "../workspaces/workspaces";

const linkFields = {
  id: inviteLinks.id, email: inviteLinks.email, expiresAt: inviteLinks.expiresAt,
  revokedAt: inviteLinks.revokedAt, createdAt: inviteLinks.createdAt,
};
const activeLink = (workspaceId: string, id: string) =>
  and(eq(inviteLinks.workspaceId, workspaceId), eq(inviteLinks.id, id), isNull(inviteLinks.revokedAt));
const requestOf = (workspaceId: string, userId: string) =>
  and(eq(joinRequests.workspaceId, workspaceId), eq(joinRequests.userId, userId));

export const invites: InviteRepository = {
  async create(workspaceId, link) {
    const [created] = await db.insert(inviteLinks).values({ workspaceId, ...link }).returning(linkFields);
    return created;
  },

  async list(workspaceId) {
    return db.select(linkFields).from(inviteLinks)
      .where(and(eq(inviteLinks.workspaceId, workspaceId), isNull(inviteLinks.revokedAt))).orderBy(desc(inviteLinks.createdAt));
  },

  async findByTokenHash(tokenHash) {
    const [invite] = await db.select({ link: linkFields, workspace: workspaceFields }).from(inviteLinks)
      .innerJoin(organization, eq(organization.id, inviteLinks.workspaceId)).where(eq(inviteLinks.tokenHash, tokenHash));
    return invite;
  },

  async findEncryptedToken(workspaceId, id) {
    const [link] = await db.select({ token: inviteLinks.tokenEncrypted }).from(inviteLinks).where(activeLink(workspaceId, id));
    return link?.token;
  },

  async revoke(workspaceId, id) {
    const revoked = await db.update(inviteLinks).set({ revokedAt: new Date() })
      .where(activeLink(workspaceId, id)).returning({ id: inviteLinks.id });
    return revoked.length > 0;
  },

  async revokeAddressed(workspaceId, email) {
    await db.update(inviteLinks).set({ revokedAt: new Date() })
      .where(and(eq(inviteLinks.workspaceId, workspaceId), eq(inviteLinks.email, email), isNull(inviteLinks.revokedAt)));
  },

  async listRequests(workspaceId) {
    return db.select({
      id: joinRequests.id, userId: joinRequests.userId, name: user.name, email: user.email, emailVerified: user.emailVerified,
      createdAt: joinRequests.createdAt,
    }).from(joinRequests).innerJoin(user, eq(user.id, joinRequests.userId))
      .where(eq(joinRequests.workspaceId, workspaceId)).orderBy(asc(joinRequests.createdAt));
  },

  async findRequest(workspaceId, id) {
    const [request] = await db.select({ userId: joinRequests.userId, email: user.email }).from(joinRequests)
      .innerJoin(user, eq(user.id, joinRequests.userId))
      .where(and(eq(joinRequests.workspaceId, workspaceId), eq(joinRequests.id, id)));
    return request;
  },

  async hasRequest(workspaceId, userId) {
    const requests = await db.select({ id: joinRequests.id }).from(joinRequests).where(requestOf(workspaceId, userId));
    return requests.length > 0;
  },

  async createRequest(workspaceId, userId) {
    await db.insert(joinRequests).values({ workspaceId, userId }).onConflictDoNothing();
  },

  async deleteRequest(workspaceId, userId) {
    const deleted = await db.delete(joinRequests).where(requestOf(workspaceId, userId)).returning({ id: joinRequests.id });
    return deleted.length > 0;
  },

  async countRequests(workspaceIds) {
    if (!workspaceIds.length) return new Map();
    const counts = await db.select({ workspaceId: joinRequests.workspaceId, total: count() }).from(joinRequests)
      .where(inArray(joinRequests.workspaceId, workspaceIds)).groupBy(joinRequests.workspaceId);
    return new Map(counts.map(({ workspaceId, total }) => [workspaceId, total]));
  },
};
