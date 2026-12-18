import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { images, organization } from "@/db/schema";
import type { ImageRepository } from "../../domain/images/images";

export const imageRepository: ImageRepository = {
  async find(workspaceId, id) {
    const [image] = await db.select({ id: images.id, contentType: images.contentType }).from(images)
      .where(and(eq(images.workspaceId, workspaceId), eq(images.id, id)));
    return image;
  },

  async listIds(workspaceId) {
    const rows = await db.select({ id: images.id }).from(images).where(eq(images.workspaceId, workspaceId));
    return rows.map(({ id }) => id);
  },

  async replaceIcon(workspaceId, image) {
    return db.transaction(async (tx) => {
      const [current] = await tx.select({ iconId: organization.logo }).from(organization)
        .where(eq(organization.id, workspaceId)).for("no key update");
      if (image) await tx.insert(images).values({ ...image, workspaceId });
      await tx.update(organization).set({ logo: image?.id ?? null }).where(eq(organization.id, workspaceId));
      const previous = current?.iconId ?? null;
      if (previous) await tx.delete(images).where(and(eq(images.workspaceId, workspaceId), eq(images.id, previous)));
      return previous;
    });
  },
};
