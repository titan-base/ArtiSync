import { createHash } from "node:crypto";
import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { documentFolders, documentSaveRequests, documents, documentVersions, user } from "@/db/schema";
import { documentHistoryPageSize, type DocumentContent, type DocumentPlacement, type SaveDocumentResult } from "../../domain/documents/documents";

const { ownerId: folderOwner, ...folderFields } = getTableColumns(documentFolders);
const { ownerId: documentOwner, deletedAt, body, ...documentSummary } = getTableColumns(documents);
const documentFields = { ...documentSummary, body };
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const expiredSaveRequest = lte(documentSaveRequests.expiresAt, sql`statement_timestamp()`);

export async function deleteExpiredDocumentSaveRequests() {
  await db.delete(documentSaveRequests).where(expiredSaveRequest);
}

async function lockPlacement(tx: Transaction, ownerId: string) {
  await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("no key update");
}

export const personalDocuments = {
  async list(ownerId: string) {
    const [folders, entries] = await Promise.all([
      db.select(folderFields).from(documentFolders).where(eq(folderOwner, ownerId))
        .orderBy(asc(documentFolders.position), asc(documentFolders.name), asc(documentFolders.id)),
      db.select(documentSummary).from(documents).where(and(eq(documentOwner, ownerId), isNull(deletedAt)))
        .orderBy(asc(documents.position), asc(documents.title), asc(documents.id)),
    ]);
    return { folders, entries };
  },

  async loadContents(ownerId: string, ids: string[]) {
    return db.select(documentFields).from(documents)
      .where(and(eq(documentOwner, ownerId), isNull(deletedAt), inArray(documents.id, ids)));
  },

  async createVault(ownerId: string, name: string) {
    const [vault] = await db.insert(documentFolders).values({ ownerId, name }).returning(folderFields);
    return vault;
  },

  async createFolder(ownerId: string, parentId: string, name: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      const [parent] = await tx.select({ id: documentFolders.id }).from(documentFolders)
        .where(and(eq(folderOwner, ownerId), eq(documentFolders.id, parentId)));
      if (!parent) return null;
      const [folder] = await tx.insert(documentFolders).values({ ownerId, parentId, name }).returning(folderFields);
      return folder;
    });
  },

  async renameFolder(ownerId: string, id: string, name: string) {
    const [folder] = await db.update(documentFolders).set({ name })
      .where(and(eq(folderOwner, ownerId), eq(documentFolders.id, id))).returning(folderFields);
    return folder ?? null;
  },

  async deleteFolder(ownerId: string, id: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      const scope = and(eq(folderOwner, ownerId), eq(documentFolders.id, id));
      const [folder] = await tx.select(folderFields).from(documentFolders).where(scope).for("update");
      if (!folder) return "missing" as const;

      const [child] = await tx.select({ id: documentFolders.id }).from(documentFolders)
        .where(and(eq(folderOwner, ownerId), eq(documentFolders.parentId, id))).limit(1);
      const documentScope = and(eq(documentOwner, ownerId), eq(documents.folderId, id));
      // 復元との競合を避けるため、削除済み文書も含めてロックする。
      const entries = await tx.select({ deletedAt }).from(documents).where(documentScope).for("update");
      if (child || entries.some((entry) => !entry.deletedAt)) return "not-empty" as const;

      let root = folder.parentId;
      if (root && entries.length) {
        const folders = await tx.select(folderFields).from(documentFolders).where(eq(folderOwner, ownerId));
        const byId = new Map(folders.map((item) => [item.id, item]));
        for (let parent = byId.get(root)?.parentId; parent; parent = byId.get(root)?.parentId) root = parent;
      }
      await tx.update(documents).set({ folderId: root, position: 0 }).where(documentScope);
      await tx.delete(documentFolders).where(scope);
      return "deleted" as const;
    });
  },

  async deleteDocument(ownerId: string, id: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      const [entry] = await tx.update(documents).set({ deletedAt: new Date() })
        .where(and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt))).returning({ id: documents.id });
      return Boolean(entry);
    });
  },

  async listDeleted(ownerId: string) {
    return db.select({ id: documents.id, title: documents.title, folderId: documents.folderId }).from(documents)
      .where(and(eq(documentOwner, ownerId), isNotNull(deletedAt))).orderBy(desc(deletedAt));
  },

  async restoreDocument(ownerId: string, id: string, vaultId?: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      const scope = and(eq(documentOwner, ownerId), eq(documents.id, id), isNotNull(deletedAt));
      const [target] = await tx.select({ folderId: documents.folderId }).from(documents).where(scope).for("update");
      if (!target) return null;
      let vault;
      if (!vaultId && !target.folderId) {
        [vault] = await tx.select(folderFields).from(documentFolders)
          .where(and(eq(folderOwner, ownerId), isNull(documentFolders.parentId), eq(documentFolders.name, "復元した文書"))).limit(1);
        if (!vault) [vault] = await tx.insert(documentFolders).values({ ownerId, name: "復元した文書" }).returning(folderFields);
        vaultId = vault.id;
      }
      if (vaultId) {
        const [vault] = await tx.select({ id: documentFolders.id }).from(documentFolders)
          .where(and(eq(folderOwner, ownerId), eq(documentFolders.id, vaultId), isNull(documentFolders.parentId)))
          .for("key share");
        if (!vault) return null;
      }

      const [entry] = await tx.update(documents).set({ deletedAt: null, ...(vaultId ? { folderId: vaultId, position: 0 } : {}) })
        .where(scope)
        .returning(documentFields);
      return { entry, vault };
    });
  },

  async createDocument(ownerId: string, folderId: string, title: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      const [folder] = await tx.select({ id: documentFolders.id }).from(documentFolders)
        .where(and(eq(folderOwner, ownerId), eq(documentFolders.id, folderId)));
      if (!folder) return null;
      const [entry] = await tx.insert(documents).values({ ownerId, folderId, title })
        .returning(documentFields);
      await tx.insert(documentVersions).values({ documentId: entry.id, revision: entry.revision, title, body: entry.body });
      return entry;
    });
  },

  async save(ownerId: string, id: string, revision: number, requestId: string, content: DocumentContent): Promise<SaveDocumentResult> {
    return db.transaction(async (tx) => {
      const scope = and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt));
      const [current] = await tx.select(documentFields).from(documents).where(scope).for("update");
      if (!current) return { status: "missing" } as const;
      const key = { documentId: id, ownerId, requestId };
      const fingerprint = createHash("sha256").update(JSON.stringify([revision, content.title, content.body])).digest("hex");
      const requestScope = and(
        eq(documentSaveRequests.documentId, id), eq(documentSaveRequests.ownerId, ownerId),
        eq(documentSaveRequests.requestId, requestId),
      );
      const [processed] = await tx.select({
        fingerprint: documentSaveRequests.fingerprint,
        result: documentSaveRequests.result,
        expired: expiredSaveRequest,
      }).from(documentSaveRequests).where(requestScope);
      if (processed && !processed.expired) return processed.fingerprint === fingerprint
        ? processed.result as SaveDocumentResult : { status: "request-mismatch" };
      if (processed) await tx.delete(documentSaveRequests).where(and(requestScope, expiredSaveRequest));

      if (revision <= current.revision && current.title === content.title && current.body === content.body) {
        return { status: "saved", entry: current };
      }
      if (revision !== current.revision) return { status: "conflict", entry: current };

      const [entry] = await tx.update(documents).set({ ...content, revision: revision + 1 }).where(scope).returning(documentFields);
      const result = { status: "saved", entry } as const;
      await tx.insert(documentSaveRequests).values({ ...key, fingerprint, result });
      return result;
    });
  },

  async restoreVersion(ownerId: string, id: string, revision: number, source: number) {
    return db.transaction(async (tx) => {
      const scope = and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt));
      const [current] = await tx.select(documentFields).from(documents).where(scope).for("update");
      if (!current) return { status: "missing" } as const;
      if (current.revision !== revision) return { status: "conflict", entry: current } as const;
      const [version] = await tx.select({ title: documentVersions.title, body: documentVersions.body })
        .from(documentVersions).where(and(eq(documentVersions.documentId, id), eq(documentVersions.revision, source)));
      if (!version) return { status: "missing" } as const;
      await tx.insert(documentVersions).values({
        documentId: id,
        revision: current.revision,
        title: current.title,
        body: current.body,
        message: "復元前の内容を保存",
      }).onConflictDoNothing({ target: [documentVersions.documentId, documentVersions.revision] });
      const [entry] = await tx.update(documents).set({ ...version, revision: revision + 1 }).where(scope).returning(documentFields);
      await tx.insert(documentVersions).values({
        documentId: id, revision: entry.revision, ...version, restoredFromRevision: source, message: `版 ${source} を復元`,
      });
      return { status: "saved", entry } as const;
    });
  },

  async move(ownerId: string, kind: "folders" | "entries", id: string, { parentId, beforeId }: DocumentPlacement) {
    return db.transaction(async (tx) => {
      // Serialize position updates across all of this owner's sibling lists.
      await lockPlacement(tx, ownerId);
      const folders = await tx.select(folderFields).from(documentFolders).where(eq(folderOwner, ownerId))
        .orderBy(asc(documentFolders.position), asc(documentFolders.name), asc(documentFolders.id));
      const byId = new Map(folders.map((folder) => [folder.id, folder]));
      if (parentId && !byId.has(parentId)) return null;
      const entries = kind === "folders" ? folders : await tx.select({
        id: documents.id, parentId: documents.folderId, position: documents.position,
      }).from(documents).where(and(eq(documentOwner, ownerId), isNull(deletedAt)))
        .orderBy(asc(documents.position), asc(documents.title), asc(documents.id));
      const source = entries.find((entry) => entry.id === id);
      if (!source) return null;
      if (kind === "folders") {
        if ((source.parentId === null) !== (parentId === null)) return null;
        for (let ancestor = parentId; ancestor; ancestor = byId.get(ancestor)?.parentId ?? null) {
          if (ancestor === id) return null;
        }
      }
      const siblings = entries.filter((entry) => entry.parentId === parentId && entry.id !== id);
      const index = beforeId ? siblings.findIndex((entry) => entry.id === beforeId) : siblings.length;
      if (index < 0) return null;
      siblings.splice(index, 0, source);
      const changes = siblings.map((entry, rank) => ({ id: entry.id, parentId, position: rank - siblings.length }));
      for (const [rank, change] of changes.entries()) {
        const previous = siblings[rank];
        if (previous.parentId === parentId && previous.position === change.position) continue;
        if (kind === "folders") {
          const [updated] = await tx.update(documentFolders).set({ parentId, position: change.position })
            .where(and(eq(folderOwner, ownerId), eq(documentFolders.id, change.id))).returning({ id: documentFolders.id });
          if (!updated) throw new Error("Document folder changed during move");
        } else {
          const [updated] = await tx.update(documents).set({ folderId: parentId, position: change.position })
            .where(and(eq(documentOwner, ownerId), eq(documents.id, change.id), isNull(deletedAt))).returning({ id: documents.id });
          if (!updated) throw new Error("Document changed during move");
        }
      }
      return changes;
    });
  },

  async recordVersion(ownerId: string, id: string, revision: number, message: string) {
    return db.transaction(async (tx) => {
      const [current] = await tx.select(documentFields).from(documents)
        .where(and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt))).for("update");
      if (!current) return "missing";
      if (current.revision !== revision) return "conflict";
      const [existing] = await tx.select({ revision: documentVersions.revision })
        .from(documentVersions).where(and(eq(documentVersions.documentId, id), eq(documentVersions.revision, revision)));
      if (existing) return "unchanged";

      await tx.insert(documentVersions).values({
        documentId: id, revision, message, title: current.title, body: current.body,
      });
      return "saved";
    });
  },

  async listVersions(ownerId: string, id: string, before?: number) {
    return db.select({
      revision: documentVersions.revision,
      message: documentVersions.message,
      title: documentVersions.title,
      createdAt: documentVersions.createdAt,
    }).from(documentVersions)
      .innerJoin(documents, eq(documentVersions.documentId, documents.id))
      .where(and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt),
        before === undefined ? undefined : lt(documentVersions.revision, before)))
      .orderBy(desc(documentVersions.revision)).limit(documentHistoryPageSize + 1);
  },

  async getVersion(ownerId: string, id: string, revision: number) {
    const [version] = await db.select({ title: documentVersions.title, body: documentVersions.body }).from(documentVersions)
      .innerJoin(documents, eq(documentVersions.documentId, documents.id))
      .where(and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt), eq(documentVersions.revision, revision)));
    return version;
  },
};
