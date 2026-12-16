import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { documentFolders, documentSaveRequests, documents, documentVersions, user } from "@/db/schema";
import { documentHistoryPageSize, type DocumentKind, type DocumentTransaction, type PersonalDocumentRepository } from "../../domain/documents/documents";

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

async function insertFolder(tx: Transaction, ownerId: string, name: string, parentId: string | null = null) {
  const [{ position }] = await tx.select({ position: sql<number>`coalesce(max(${documentFolders.position}), -1) + 1` })
    .from(documentFolders).where(and(eq(folderOwner, ownerId),
      parentId === null ? isNull(documentFolders.parentId) : eq(documentFolders.parentId, parentId)));
  const [folder] = await tx.insert(documentFolders).values({ ownerId, name, parentId, position }).returning(folderFields);
  return folder;
}

async function nextDocumentPosition(tx: Transaction, ownerId: string, folderId: string) {
  const [{ position }] = await tx.select({ position: sql<number>`coalesce(max(${documents.position}), -1) + 1` })
    .from(documents).where(and(eq(documentOwner, ownerId), eq(documents.folderId, folderId), isNull(deletedAt)));
  return position;
}

export const personalDocuments: PersonalDocumentRepository = {
  async list(ownerId: string) {
    return db.transaction(async (tx) => {
      const folders = await tx.select(folderFields).from(documentFolders).where(eq(folderOwner, ownerId))
        .orderBy(asc(documentFolders.position), asc(documentFolders.name), asc(documentFolders.id));
      const entries = await tx.select(documentSummary).from(documents).where(and(eq(documentOwner, ownerId), isNull(deletedAt)))
        .orderBy(asc(documents.position), asc(documents.title), asc(documents.id));
      return { folders, entries };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  },

  async loadContents(ownerId: string, ids: string[]) {
    return db.select(documentFields).from(documents)
      .where(and(eq(documentOwner, ownerId), isNull(deletedAt), inArray(documents.id, ids)));
  },

  async createVault(ownerId: string, name: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      return insertFolder(tx, ownerId, name);
    });
  },

  async createFolder(ownerId: string, parentId: string, name: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      const [parent] = await tx.select({ id: documentFolders.id }).from(documentFolders)
        .where(and(eq(folderOwner, ownerId), eq(documentFolders.id, parentId)));
      if (!parent) return null;
      return insertFolder(tx, ownerId, name, parentId);
    });
  },

  async renameFolder(ownerId: string, id: string, name: string) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, ownerId);
      const [folder] = await tx.update(documentFolders).set({ name })
        .where(and(eq(folderOwner, ownerId), eq(documentFolders.id, id))).returning(folderFields);
      return folder ?? null;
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

  async listVersions(ownerId: string, id: string, before?: number) {
    const versions = await db.select({
      revision: documentVersions.revision,
      message: documentVersions.message,
      title: documentVersions.title,
      createdAt: documentVersions.createdAt,
    }).from(documents)
      .leftJoin(documentVersions, and(eq(documentVersions.documentId, documents.id),
        before === undefined ? undefined : lt(documentVersions.revision, before)))
      .where(and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt)))
      .orderBy(desc(documentVersions.revision)).limit(documentHistoryPageSize + 1);
    if (!versions.length) return;
    return versions.flatMap(({ revision, message, title, createdAt }) =>
      revision === null || title === null || createdAt === null ? [] : [{ revision, message, title, createdAt }]);
  },

  async getVersion(ownerId: string, id: string, revision: number) {
    const [version] = await db.select({ title: documentVersions.title, body: documentVersions.body }).from(documentVersions)
      .innerJoin(documents, eq(documentVersions.documentId, documents.id))
      .where(and(eq(documentOwner, ownerId), eq(documents.id, id), isNull(deletedAt), eq(documentVersions.revision, revision)));
    return version;
  },

  transaction<T>(ownerId: string, work: (transaction: DocumentTransaction) => Promise<T>) {
    return db.transaction((tx) => work(documentTransaction(tx, ownerId)));
  },
};

function documentTransaction(tx: Transaction, ownerId: string): DocumentTransaction {
  const ownedFolder = eq(folderOwner, ownerId);
  const ownedDocument = eq(documentOwner, ownerId);
  const folderScope = (id: string) => and(ownedFolder, eq(documentFolders.id, id));
  const activeDocument = (id: string) => and(ownedDocument, eq(documents.id, id), isNull(deletedAt));
  const deletedDocument = (id: string) => and(ownedDocument, eq(documents.id, id), isNotNull(deletedAt));
  const folderContents = (id: string) => and(ownedDocument, eq(documents.folderId, id));
  const saveRequestScope = (id: string, requestId: string) => and(
    eq(documentSaveRequests.documentId, id), eq(documentSaveRequests.ownerId, ownerId),
    eq(documentSaveRequests.requestId, requestId),
  );
  const rootFolder = and(ownedFolder, isNull(documentFolders.parentId));

  return {
    lockPlacement: () => lockPlacement(tx, ownerId),

    async findFolder(id) {
      const [folder] = await tx.select(folderFields).from(documentFolders).where(folderScope(id));
      return folder;
    },

    async insertDocument(folderId, title) {
      const position = await nextDocumentPosition(tx, ownerId, folderId);
      const [entry] = await tx.insert(documents).values({ ownerId, folderId, title, position }).returning(documentFields);
      return entry;
    },

    async lockFolder(id) {
      const [folder] = await tx.select(folderFields).from(documentFolders).where(folderScope(id)).for("update");
      return folder;
    },

    async hasChildFolder(id) {
      const [child] = await tx.select({ id: documentFolders.id }).from(documentFolders)
        .where(and(ownedFolder, eq(documentFolders.parentId, id))).limit(1);
      return Boolean(child);
    },

    lockFolderDocuments(id) {
      // 復元と競合しないよう、削除済みの文書もロックする。
      return tx.select({ deletedAt }).from(documents).where(folderContents(id)).for("update");
    },

    async relocateDeletedDocuments(id, folderId) {
      await tx.update(documents).set({
        folderId, position: folderId === null ? 0 : await nextDocumentPosition(tx, ownerId, folderId),
      })
        .where(and(folderContents(id), isNotNull(deletedAt)));
    },

    async removeFolder(id) {
      await tx.delete(documentFolders).where(folderScope(id));
    },

    async lockDeletedDocument(id) {
      const [entry] = await tx.select({ folderId: documents.folderId }).from(documents)
        .where(deletedDocument(id)).for("update");
      return entry;
    },

    async findRootFolderByName(name) {
      const [folder] = await tx.select(folderFields).from(documentFolders)
        .where(and(rootFolder, eq(documentFolders.name, name)))
        .orderBy(asc(documentFolders.position), asc(documentFolders.id)).limit(1);
      return folder;
    },

    async createRootFolder(name) {
      return insertFolder(tx, ownerId, name);
    },

    async lockRootFolder(id) {
      const [folder] = await tx.select({ id: documentFolders.id }).from(documentFolders)
        .where(and(rootFolder, eq(documentFolders.id, id))).for("key share");
      return Boolean(folder);
    },

    async markRestored(id, vaultId) {
      const [entry] = await tx.update(documents).set({ deletedAt: null, ...(vaultId ? { folderId: vaultId, position: await nextDocumentPosition(tx, ownerId, vaultId) } : {}) })
        .where(deletedDocument(id)).returning(documentFields);
      return entry;
    },

    listFolders() {
      return tx.select(folderFields).from(documentFolders).where(ownedFolder)
        .orderBy(asc(documentFolders.position), asc(documentFolders.name), asc(documentFolders.id));
    },

    listDocumentPositions() {
      return tx.select({ id: documents.id, parentId: documents.folderId, position: documents.position })
        .from(documents).where(and(ownedDocument, isNull(deletedAt)))
        .orderBy(asc(documents.position), asc(documents.title), asc(documents.id));
    },

    async setPosition(kind: DocumentKind, { id, parentId, position }) {
      if (kind === "folders") {
        const [updated] = await tx.update(documentFolders).set({ parentId, position })
          .where(folderScope(id)).returning({ id: documentFolders.id });
        return Boolean(updated);
      }
      const [updated] = await tx.update(documents).set({ folderId: parentId, position })
        .where(activeDocument(id)).returning({ id: documents.id });
      return Boolean(updated);
    },

    async lockDocument(id) {
      const [entry] = await tx.select(documentFields).from(documents).where(activeDocument(id)).for("update");
      return entry;
    },

    async findSaveRequest(id, requestId) {
      const [request] = await tx.select({
        fingerprint: documentSaveRequests.fingerprint,
        revision: documentSaveRequests.revision,
        expired: sql<boolean>`${expiredSaveRequest}`,
      }).from(documentSaveRequests).where(saveRequestScope(id, requestId));
      return request;
    },

    async deleteExpiredSaveRequest(id, requestId) {
      await tx.delete(documentSaveRequests).where(and(saveRequestScope(id, requestId), expiredSaveRequest));
    },

    async recordSaveRequest(id, requestId, fingerprint, revision) {
      await tx.insert(documentSaveRequests).values({ documentId: id, ownerId, requestId, fingerprint, revision });
    },

    async updateContent(id, revision, content) {
      const [entry] = await tx.update(documents).set({ ...content, revision }).where(activeDocument(id)).returning(documentFields);
      return entry;
    },

    async findVersion(documentId, revision) {
      const [version] = await tx.select({ title: documentVersions.title, body: documentVersions.body })
        .from(documentVersions).where(and(eq(documentVersions.documentId, documentId), eq(documentVersions.revision, revision)));
      return version;
    },

    async insertVersion(version) {
      const [inserted] = await tx.insert(documentVersions).values(version)
        .onConflictDoNothing({ target: [documentVersions.documentId, documentVersions.revision] })
        .returning({ revision: documentVersions.revision });
      return Boolean(inserted);
    },
  };
}
