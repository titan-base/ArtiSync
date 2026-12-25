export const maxDocumentBytes = 512 * 1024;
export const documentHistoryPageSize = 30;

export type DocumentContent = {
  title: string;
  body: string;
};

export type DocumentFolder = {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
};

export type DocumentEntry = DocumentContent & {
  id: string;
  folderId: string | null;
  revision: number;
  position: number;
};
export type DocumentSummary = Omit<DocumentEntry, "body">;
export type DocumentListing = DocumentSummary & { body?: string; bodyRevision?: number; bodyTitle?: string };

export type DocumentVersion = DocumentContent & {
  revision: number;
  message: string | null;
  createdAt: string;
  // この版の内容を最後に編集した人。アカウントが消えていれば null。
  editorName: string | null;
};
export type DocumentVersionSummary = Omit<DocumentVersion, "body">;

export type DocumentProject = { id: string; name: string };

// moved は、文書が同じワークスペースの別のプロジェクト（project）へ移されていたことを表す。
export type SaveDocumentResult =
  | { status: "missing" }
  | { status: "request-mismatch" }
  | { status: "moved"; project: DocumentProject }
  | { status: "saved" | "conflict"; entry: DocumentEntry };

// parentId が null なら、プロジェクトの一番上に置く。projectId は別のプロジェクトへ移すときだけ指定する。
export type DocumentPlacement = { parentId: string | null; beforeId?: string; projectId?: string };
export type DocumentPosition = { id: string; parentId: string | null; position: number };

// 文書を読み書きする範囲。すべての SQL をワークスペースとプロジェクトで絞り込む。
export type DocumentScope = { workspaceId: string; projectId: string; userId: string };

export interface DocumentRepository {
  list(scope: DocumentScope): Promise<{ folders: DocumentFolder[]; entries: DocumentSummary[] }>;
  loadContents(scope: DocumentScope, ids: string[]): Promise<DocumentEntry[]>;
  createFolder(scope: DocumentScope, parentId: string | null, name: string): Promise<DocumentFolder | null>;
  renameFolder(scope: DocumentScope, id: string, name: string): Promise<DocumentFolder | null>;
  deleteDocument(scope: DocumentScope, id: string): Promise<boolean>;
  listDeleted(scope: DocumentScope): Promise<Array<Pick<DocumentEntry, "id" | "title" | "folderId">>>;
  listVersions(scope: DocumentScope, id: string, before?: number): Promise<Array<Omit<DocumentVersionSummary, "createdAt"> & { createdAt: Date }> | undefined>;
  getVersion(scope: DocumentScope, id: string, revision: number): Promise<DocumentContent | undefined>;
  transaction<T>(scope: DocumentScope, work: (transaction: DocumentTransaction) => Promise<T>): Promise<T>;
}

export type DocumentKind = "folders" | "entries";

export function calculateDocumentMove(
  folders: DocumentFolder[],
  entries: DocumentPosition[],
  kind: DocumentKind,
  id: string,
  { parentId, beforeId }: DocumentPlacement,
) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  if (parentId && !byId.has(parentId)) return null;
  const source = entries.find((entry) => entry.id === id);
  if (!source) return null;
  if (kind === "folders") {
    const visited = new Set<string>();
    for (let ancestor = parentId; ancestor; ancestor = byId.get(ancestor)?.parentId ?? null) {
      if (ancestor === id || visited.has(ancestor)) return null;
      visited.add(ancestor);
    }
  }

  const siblings = entries.filter((entry) => entry.parentId === parentId && entry.id !== id);
  const index = beforeId ? siblings.findIndex((entry) => entry.id === beforeId) : siblings.length;
  if (index < 0) return null;
  siblings.splice(index, 0, source);

  const positions = siblings.map((entry, rank) => ({ id: entry.id, parentId, position: rank - siblings.length }));
  const changed = positions.filter((entry, rank) =>
    siblings[rank].parentId !== entry.parentId || siblings[rank].position !== entry.position,
  );
  return { positions, changed };
}

export interface DocumentTransaction {
  lockPlacement(): Promise<void>;
  findFolder(id: string): Promise<DocumentFolder | undefined>;
  insertDocument(folderId: string | null, title: string): Promise<DocumentEntry>;
  lockFolder(id: string): Promise<DocumentFolder | undefined>;
  hasChildFolder(id: string): Promise<boolean>;
  lockFolderDocuments(id: string): Promise<{ deletedAt: Date | null }[]>;
  relocateDeletedDocuments(id: string, folderId: string | null): Promise<void>;
  removeFolder(id: string): Promise<void>;
  lockDeletedDocument(id: string): Promise<{ folderId: string | null } | undefined>;
  markRestored(id: string): Promise<DocumentEntry>;
  listFolders(): Promise<DocumentFolder[]>;
  listDocumentPositions(): Promise<DocumentPosition[]>;
  // フォルダは中のフォルダと文書ごと移す。移す対象か移動先がなければ false を返す。
  moveToProject(kind: DocumentKind, id: string, target: { projectId: string; parentId: string | null }): Promise<boolean>;
  setPosition(kind: DocumentKind, position: DocumentPosition): Promise<boolean>;
  lockDocument(id: string): Promise<(DocumentEntry & { updatedBy: string | null }) | undefined>;
  // 文書が同じワークスペースの別のプロジェクトにあれば、そのプロジェクトを返す。
  findMovedProject(id: string): Promise<DocumentProject | undefined>;
  findSaveRequest(id: string, requestId: string): Promise<{ fingerprint: string; revision: number; expired: boolean } | undefined>;
  deleteExpiredSaveRequest(id: string, requestId: string): Promise<void>;
  recordSaveRequest(id: string, requestId: string, fingerprint: string, revision: number): Promise<void>;
  updateContent(id: string, revision: number, content: DocumentContent): Promise<DocumentEntry>;
  findVersion(documentId: string, revision: number): Promise<DocumentContent | undefined>;
  insertVersion(version: DocumentContent & {
    documentId: string;
    revision: number;
    editedBy: string | null;
    message?: string;
    restoredFromRevision?: number;
  }): Promise<boolean>;
}
