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
export type DocumentListing = DocumentSummary & { body?: string };

export type DocumentVersion = DocumentContent & {
  revision: number;
  message: string | null;
  createdAt: string;
};
export type DocumentVersionSummary = Omit<DocumentVersion, "body">;

export type SaveDocumentResult =
  | { status: "missing" }
  | { status: "request-mismatch" }
  | { status: "saved" | "conflict"; entry: DocumentEntry };

export type DocumentPlacement = { parentId: string | null; beforeId?: string };
export type DocumentPosition = { id: string; parentId: string | null; position: number };

export interface PersonalDocumentRepository {
  list(ownerId: string): Promise<{ folders: DocumentFolder[]; entries: DocumentSummary[] }>;
  loadContents(ownerId: string, ids: string[]): Promise<DocumentEntry[]>;
  createVault(ownerId: string, name: string): Promise<DocumentFolder>;
  createFolder(ownerId: string, parentId: string, name: string): Promise<DocumentFolder | null>;
  renameFolder(ownerId: string, id: string, name: string): Promise<DocumentFolder | null>;
  deleteFolder(ownerId: string, id: string): Promise<"deleted" | "missing" | "not-empty">;
  deleteDocument(ownerId: string, id: string): Promise<boolean>;
  listDeleted(ownerId: string): Promise<Array<Pick<DocumentEntry, "id" | "title" | "folderId">>>;
  restoreDocument(ownerId: string, id: string, vaultId?: string): Promise<{ entry: DocumentEntry; vault?: DocumentFolder } | null>;
  createDocument(ownerId: string, folderId: string, title: string): Promise<DocumentEntry | null>;
  save(ownerId: string, id: string, revision: number, requestId: string, content: DocumentContent): Promise<SaveDocumentResult>;
  restoreVersion(ownerId: string, id: string, revision: number, source: number): Promise<SaveDocumentResult>;
  move(ownerId: string, kind: "folders" | "entries", id: string, placement: DocumentPlacement): Promise<DocumentPosition[] | null>;
  recordVersion(ownerId: string, id: string, revision: number, message: string): Promise<"saved" | "missing" | "conflict" | "unchanged">;
  listVersions(ownerId: string, id: string, before?: number): Promise<Array<Omit<DocumentVersionSummary, "createdAt"> & { createdAt: Date }>>;
  getVersion(ownerId: string, id: string, revision: number): Promise<DocumentContent | undefined>;
}
