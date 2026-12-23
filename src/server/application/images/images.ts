import { randomUUID } from "node:crypto";
import { detectImageType, maxImageBytes, type ImageRepository, type ImageStorage } from "../../domain/images/images";
import { OperationError } from "../../domain/workspaces/errors";
import type { WorkspaceRepository } from "../../domain/workspaces/workspaces";
import type { WorkspaceAccess } from "../workspaces/access";

export { maxImageBytes } from "../../domain/images/images";

export function createImageService({ repository, storage, workspaces, access }: {
  repository: ImageRepository;
  storage: ImageStorage;
  workspaces: Pick<WorkspaceRepository, "exclusively">;
  access: WorkspaceAccess;
}) {
  // 消せなかったファイルは参照されないだけなので、操作は失敗にしない。
  async function discard(id: string | null) {
    if (id) await storage.remove(id).catch((error: unknown) => console.error("Failed to remove an image", error));
  }

  return {
    async read(userId: string, slug: string, id: string) {
      const { workspace } = await access.view(userId, slug);
      const image = await repository.find(workspace.id, id);
      const bytes = image && await storage.get(image.id);
      if (!image || !bytes) throw new OperationError("not-found", "画像が見つかりません。");
      return { contentType: image.contentType, bytes };
    },

    async setTeamIcon(userId: string, slug: string, bytes: Uint8Array) {
      const { workspace } = await access.manageTeam(userId, slug);
      const contentType = bytes.length <= maxImageBytes ? detectImageType(bytes) : undefined;
      if (!contentType) throw new OperationError("invalid", "2 MB 以内の PNG・JPEG・WebP を選んでください。");
      const image = { id: randomUUID(), contentType };
      await storage.put(image.id, bytes);
      try {
        await discard(await workspaces.exclusively(workspace.id, async () => {
          // 順番を待つ間に、チームが削除されたり権限を失ったりしていることがある。
          await access.manageTeam(userId, slug);
          return repository.replaceIcon(workspace.id, image);
        }));
      } catch (error) {
        await discard(image.id);
        throw error;
      }
      return image.id;
    },

    async removeTeamIcon(userId: string, slug: string) {
      const { workspace } = await access.manageTeam(userId, slug);
      await discard(await repository.replaceIcon(workspace.id, null));
    },
  };
}

export type ImageService = ReturnType<typeof createImageService>;
