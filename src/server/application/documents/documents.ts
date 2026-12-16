import { createHash } from "node:crypto";
import {
  calculateDocumentMove,
  type DocumentContent,
  type DocumentKind,
  type DocumentPlacement,
  type PersonalDocumentRepository,
  type SaveDocumentResult,
} from "../../domain/documents/documents";

export { documentHistoryPageSize, maxDocumentBytes } from "../../domain/documents/documents";

const recoveryVaultName = "復元した文書";

export function createDocumentService(repository: PersonalDocumentRepository) {
  return {
    list: repository.list.bind(repository),
    loadContents: repository.loadContents.bind(repository),
    createVault: repository.createVault.bind(repository),
    createFolder: repository.createFolder.bind(repository),
    renameFolder: repository.renameFolder.bind(repository),
    deleteDocument: repository.deleteDocument.bind(repository),
    listDeleted: repository.listDeleted.bind(repository),
    listVersions: repository.listVersions.bind(repository),
    getVersion: repository.getVersion.bind(repository),

    async createDocument(ownerId: string, folderId: string, title: string) {
      return repository.transaction(ownerId, async (tx) => {
        await tx.lockPlacement();
        if (!(await tx.findFolder(folderId))) return null;
        const entry = await tx.insertDocument(folderId, title);
        if (!(await tx.insertVersion({
          documentId: entry.id, revision: entry.revision, title: entry.title, body: entry.body,
        }))) throw new Error("Initial document version already exists");
        return entry;
      });
    },

    async save(ownerId: string, id: string, revision: number, requestId: string, content: DocumentContent): Promise<SaveDocumentResult> {
      const fingerprint = createHash("sha256").update(JSON.stringify([revision, content.title, content.body])).digest("hex");
      return repository.transaction(ownerId, async (tx) => {
        const current = await tx.lockDocument(id);
        if (!current) return { status: "missing" };

        const processed = await tx.findSaveRequest(id, requestId);
        if (processed && !processed.expired) {
          if (processed.fingerprint !== fingerprint) return { status: "request-mismatch" };
          // 照合済みの再送内容から、保存時点のタイトルと本文を返す。
          const entry = current.revision === processed.revision
            ? current
            : { ...current, ...content, revision: processed.revision };
          return { status: "saved", entry };
        }
        if (processed) await tx.deleteExpiredSaveRequest(id, requestId);

        const alreadySaved = revision <= current.revision && current.title === content.title && current.body === content.body;
        if (!alreadySaved && revision !== current.revision) return { status: "conflict", entry: current };

        const entry = alreadySaved ? current : await tx.updateContent(id, revision + 1, content);
        await tx.recordSaveRequest(id, requestId, fingerprint, entry.revision);
        return { status: "saved", entry };
      });
    },

    async deleteFolder(ownerId: string, id: string) {
      return repository.transaction(ownerId, async (tx) => {
        await tx.lockPlacement();
        const folder = await tx.lockFolder(id);
        if (!folder) return "missing";
        if (await tx.hasChildFolder(id)) return "not-empty";
        const entries = await tx.lockFolderDocuments(id);
        if (entries.some((entry) => !entry.deletedAt)) return "not-empty";

        if (entries.length) {
          let root = folder.parentId;
          if (root) {
            const folders = await tx.listFolders();
            const byId = new Map(folders.map((item) => [item.id, item]));
            const visited = new Set([id, root]);
            for (let parent = byId.get(root)?.parentId; parent; parent = byId.get(root)?.parentId) {
              if (visited.has(parent)) {
                root = null;
                break;
              }
              visited.add(parent);
              root = parent;
            }
          }
          await tx.relocateDeletedDocuments(id, root);
        }
        await tx.removeFolder(id);
        return "deleted";
      });
    },

    async restoreDocument(ownerId: string, id: string, vaultId?: string) {
      return repository.transaction(ownerId, async (tx) => {
        await tx.lockPlacement();
        const target = await tx.lockDeletedDocument(id);
        if (!target) return null;

        let vault;
        if (!vaultId && !target.folderId) {
          vault = await tx.findRootFolderByName(recoveryVaultName) ?? await tx.createRootFolder(recoveryVaultName);
          vaultId = vault.id;
        }
        if (vaultId && !(await tx.lockRootFolder(vaultId))) return null;
        const entry = await tx.markRestored(id, vaultId);
        return { entry, vault };
      });
    },

    async move(ownerId: string, kind: DocumentKind, id: string, placement: DocumentPlacement) {
      return repository.transaction(ownerId, async (tx) => {
        await tx.lockPlacement();
        const folders = await tx.listFolders();
        const entries = kind === "folders" ? folders : await tx.listDocumentPositions();
        const move = calculateDocumentMove(folders, entries, kind, id, placement);
        if (!move) return null;

        for (const position of move.changed) {
          if (!(await tx.setPosition(kind, position))) throw new Error("Document placement changed during move");
        }
        return move.positions;
      });
    },

    async restoreVersion(ownerId: string, id: string, revision: number, source: number): Promise<SaveDocumentResult> {
      return repository.transaction(ownerId, async (tx) => {
        const current = await tx.lockDocument(id);
        if (!current) return { status: "missing" };
        if (current.revision !== revision) return { status: "conflict", entry: current };
        const version = await tx.findVersion(id, source);
        if (!version) return { status: "missing" };

        await tx.insertVersion({
          documentId: id, revision, title: current.title, body: current.body, message: "復元前の内容を保存",
        });
        const entry = await tx.updateContent(id, revision + 1, version);
        if (!(await tx.insertVersion({
          documentId: id, revision: entry.revision, ...version, restoredFromRevision: source, message: `版 ${source} を復元`,
        }))) throw new Error("Restored document version already exists");
        return { status: "saved", entry };
      });
    },

    async recordVersion(ownerId: string, id: string, revision: number, message: string) {
      return repository.transaction(ownerId, async (tx) => {
        const current = await tx.lockDocument(id);
        if (!current) return "missing";
        if (current.revision !== revision) return "conflict";
        const inserted = await tx.insertVersion({
          documentId: id, revision, message, title: current.title, body: current.body,
        });
        return inserted ? "saved" : "unchanged";
      });
    },
  };
}
