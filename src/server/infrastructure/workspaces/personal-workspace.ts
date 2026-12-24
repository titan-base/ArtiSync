import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { member, organization } from "@/db/schema";
import { withUniqueSlug } from "./slug";

// 個人用ワークスペースを 1 人に 1 つだけ作る。すでにあれば何もしない。
export async function ensurePersonalWorkspace(userId: string) {
  await withUniqueSlug((slug) => db.transaction(async (tx) => {
    const [created] = await tx.insert(organization)
      .values({ id: randomUUID(), name: "個人用", slug, kind: "personal", personalOwnerId: userId })
      .onConflictDoNothing({ target: organization.personalOwnerId }).returning({ id: organization.id });
    if (created) await tx.insert(member).values({ id: randomUUID(), organizationId: created.id, userId, role: "owner" });
  }));
}
