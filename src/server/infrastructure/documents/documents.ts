import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { documentFolders, documentSaveRequests, documents, documentVersions, organization, projects, user } from "@/db/schema";
import { documentHistoryPageSize, type DocumentKind, type DocumentRepository, type DocumentScope, type DocumentTransaction } from "../../domain/documents/documents";

const folderFields = {
  id: documentFolders.id, parentId: documentFolders.parentId, name: documentFolders.name, position: documentFolders.position,
};
const { id, folderId, title, revision, position, body, deletedAt } = getTableColumns(documents);
const documentSummary = { id, folderId, title, revision, position };
const documentFields = { ...documentSummary, body };
type ProjectScope = Pick<DocumentScope, "workspaceId" | "projectId">;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const expiredSaveRequest = lte(documentSaveRequests.expiresAt, sql`statement_timestamp()`);

export async function deleteExpiredDocumentSaveRequests() {
  await db.delete(documentSaveRequests).where(expiredSaveRequest);
}

const ownFolders = ({ workspaceId, projectId }: ProjectScope) =>
  and(eq(documentFolders.workspaceId, workspaceId), eq(documentFolders.projectId, projectId));
const ownDocuments = ({ workspaceId, projectId }: ProjectScope) =>
  and(eq(documents.workspaceId, workspaceId), eq(documents.projectId, projectId));

// プロジェクトをまたぐ移動もあるため、ワークスペースの行をロックして並び順の変更を 1 件ずつ行う。
async function lockPlacement(tx: Transaction, { workspaceId }: ProjectScope) {
  await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, workspaceId)).for("no key update");
}

async function nextFolderPosition(tx: Transaction, scope: ProjectScope, parentId: string | null) {
  const [{ position }] = await tx.select({ position: sql<number>`coalesce(max(${documentFolders.position}), -1) + 1` })
    .from(documentFolders).where(and(ownFolders(scope),
      parentId === null ? isNull(documentFolders.parentId) : eq(documentFolders.parentId, parentId)));
  return position;
}

async function nextDocumentPosition(tx: Transaction, scope: ProjectScope, folderId: string | null) {
  const [{ position }] = await tx.select({ position: sql<number>`coalesce(max(${documents.position}), -1) + 1` })
    .from(documents).where(and(ownDocuments(scope), isNull(deletedAt),
      folderId === null ? isNull(documents.folderId) : eq(documents.folderId, folderId)));
  return position;
}

export const documentRepository: DocumentRepository = {
  async list(scope) {
    return db.transaction(async (tx) => {
      const folders = await tx.select(folderFields).from(documentFolders).where(ownFolders(scope))
        .orderBy(asc(documentFolders.position), asc(documentFolders.name), asc(documentFolders.id));
      const entries = await tx.select(documentSummary).from(documents).where(and(ownDocuments(scope), isNull(deletedAt)))
        .orderBy(asc(documents.position), asc(documents.title), asc(documents.id));
      return { folders, entries };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  },

  async loadContents(scope, ids) {
    return db.select(documentFields).from(documents)
      .where(and(ownDocuments(scope), isNull(deletedAt), inArray(documents.id, ids)));
  },

  async createFolder(scope, parentId, name) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, scope);
      if (parentId) {
        const [parent] = await tx.select({ id: documentFolders.id }).from(documentFolders)
          .where(and(ownFolders(scope), eq(documentFolders.id, parentId)));
        if (!parent) return null;
      }
      const { workspaceId, projectId } = scope;
      const position = await nextFolderPosition(tx, scope, parentId);
      const [folder] = await tx.insert(documentFolders).values({ workspaceId, projectId, name, parentId, position }).returning(folderFields);
      return folder;
    });
  },

  async renameFolder(scope, id, name) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, scope);
      const [folder] = await tx.update(documentFolders).set({ name })
        .where(and(ownFolders(scope), eq(documentFolders.id, id))).returning(folderFields);
      return folder ?? null;
    });
  },

  async deleteDocument(scope, id) {
    return db.transaction(async (tx) => {
      await lockPlacement(tx, scope);
      const [entry] = await tx.update(documents).set({ deletedAt: new Date() })
        .where(and(ownDocuments(scope), eq(documents.id, id), isNull(deletedAt))).returning({ id: documents.id });
      return Boolean(entry);
    });
  },

  async listDeleted(scope) {
    return db.select({ id: documents.id, title: documents.title, folderId: documents.folderId }).from(documents)
      .where(and(ownDocuments(scope), isNotNull(deletedAt))).orderBy(desc(deletedAt));
  },

  async listVersions(scope, id, before) {
    const versions = await db.select({
      revision: documentVersions.revision,
      message: documentVersions.message,
      title: documentVersions.title,
      createdAt: documentVersions.createdAt,
      editorName: user.name,
    }).from(documents)
      .leftJoin(documentVersions, and(eq(documentVersions.documentId, documents.id),
        before === undefined ? undefined : lt(documentVersions.revision, before)))
      .leftJoin(user, eq(user.id, documentVersions.editedBy))
      .where(and(ownDocuments(scope), eq(documents.id, id), isNull(deletedAt)))
      .orderBy(desc(documentVersions.revision)).limit(documentHistoryPageSize + 1);
    if (!versions.length) return;
    return versions.flatMap(({ revision, message, title, createdAt, editorName }) =>
      revision === null || title === null || createdAt === null ? [] : [{ revision, message, title, createdAt, editorName }]);
  },

  async getVersion(scope, id, revision) {
    const [version] = await db.select({ title: documentVersions.title, body: documentVersions.body }).from(documentVersions)
      .innerJoin(documents, eq(documentVersions.documentId, documents.id))
      .where(and(ownDocuments(scope), eq(documents.id, id), isNull(deletedAt), eq(documentVersions.revision, revision)));
    return version;
  },

  transaction<T>(scope: DocumentScope, work: (transaction: DocumentTransaction) => Promise<T>) {
    return db.transaction((tx) => work(documentTransaction(tx, scope)));
  },
};

function documentTransaction(tx: Transaction, scope: DocumentScope): DocumentTransaction {
  const { workspaceId, projectId, userId } = scope;
  const ownedFolder = ownFolders(scope);
  const ownedDocument = ownDocuments(scope);
  const folderScope = (id: string) => and(ownedFolder, eq(documentFolders.id, id));
  const activeDocument = (id: string) => and(ownedDocument, eq(documents.id, id), isNull(deletedAt));
  const deletedDocument = (id: string) => and(ownedDocument, eq(documents.id, id), isNotNull(deletedAt));
  const folderContents = (id: string) => and(ownedDocument, eq(documents.folderId, id));
  const saveRequestScope = (id: string, requestId: string) => and(
    eq(documentSaveRequests.documentId, id), eq(documentSaveRequests.userId, userId),
    eq(documentSaveRequests.requestId, requestId),
  );

  return {
    lockPlacement: () => lockPlacement(tx, scope),

    async findFolder(id) {
      const [folder] = await tx.select(folderFields).from(documentFolders).where(folderScope(id));
      return folder;
    },

    async insertDocument(folderId, title) {
      const position = await nextDocumentPosition(tx, scope, folderId);
      const [entry] = await tx.insert(documents).values({ workspaceId, projectId, folderId, title, position, updatedBy: userId }).returning(documentFields);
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
        folderId, position: await nextDocumentPosition(tx, scope, folderId),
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

    async markRestored(id) {
      const [entry] = await tx.update(documents).set({ deletedAt: null }).where(deletedDocument(id)).returning(documentFields);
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

    async moveToProject(kind, id, { projectId: targetId, parentId }) {
      const target = { workspaceId, projectId: targetId };
      const [project] = await tx.select({ id: projects.id }).from(projects)
        .where(and(eq(projects.workspaceId, workspaceId), eq(projects.id, targetId))).for("key share");
      if (!project) return false;
      if (parentId) {
        const [parent] = await tx.select({ id: documentFolders.id }).from(documentFolders)
          .where(and(ownFolders(target), eq(documentFolders.id, parentId)));
        if (!parent) return false;
      }
      // 配下のフォルダと文書（削除済みも含む）の project_id は、外部キーの ON UPDATE CASCADE で一緒に変わる。
      const moved = kind === "folders"
        ? await tx.update(documentFolders).set({
          projectId: targetId, parentId, position: await nextFolderPosition(tx, target, parentId),
        }).where(folderScope(id)).returning({ id: documentFolders.id })
        : await tx.update(documents).set({
          projectId: targetId, folderId: parentId, position: await nextDocumentPosition(tx, target, parentId),
        }).where(activeDocument(id)).returning({ id: documents.id });
      return moved.length > 0;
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
      const [entry] = await tx.select({ ...documentFields, updatedBy: documents.updatedBy }).from(documents)
        .where(activeDocument(id)).for("update");
      return entry;
    },

    async findMovedProject(id) {
      const [project] = await tx.select({ id: projects.id, name: projects.name }).from(documents)
        .innerJoin(projects, eq(projects.id, documents.projectId))
        .where(and(eq(documents.workspaceId, workspaceId), ne(documents.projectId, projectId), eq(documents.id, id), isNull(deletedAt)));
      return project;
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
      await tx.insert(documentSaveRequests).values({ documentId: id, userId, requestId, fingerprint, revision });
    },

    async updateContent(id, revision, content) {
      const [entry] = await tx.update(documents).set({ title: content.title, body: content.body, revision, updatedBy: userId }).where(activeDocument(id)).returning(documentFields);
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
