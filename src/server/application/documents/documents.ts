import { createHash } from "node:crypto";
import { z } from "zod";
import {
  calculateDocumentMove,
  type DocumentContent,
  type DocumentKind,
  type DocumentPlacement,
  type DocumentEntry,
  type DocumentRepository,
  type DocumentScope,
  type SaveDocumentResult,
} from "../../domain/documents/documents";
import type { ProjectRepository } from "../../domain/projects/projects";
import { OperationError } from "../../domain/workspaces/errors";
import type { WorkspaceAccess } from "../workspaces/access";

export { documentHistoryPageSize, maxDocumentBytes } from "../../domain/documents/documents";

// 誰が、どのプロジェクトの文書を操作するか。
export type DocumentTarget = { userId: string; slug: string; projectId: string };

function withoutEditor({ updatedBy, ...entry }: DocumentEntry & { updatedBy: string | null }): DocumentEntry {
  void updatedBy;
  return entry;
}

export function createDocumentService(repository: DocumentRepository, access: Pick<WorkspaceAccess, "view" | "edit">,
  projects: Pick<ProjectRepository, "find">) {
  // ワークスペースでの権限だけを確かめる。プロジェクトは削除されていることがある。
  async function authorize({ userId, slug, projectId }: DocumentTarget, permission: "view" | "edit"): Promise<DocumentScope> {
    const { workspace } = await access[permission](userId, slug);
    return { workspaceId: workspace.id, projectId, userId };
  }
  const projectExists = async (scope: DocumentScope) => Boolean(await projects.find(scope.workspaceId, scope.projectId));
  const missingProject = () => new OperationError("not-found", "プロジェクトが見つかりません。");
  async function open(target: DocumentTarget, permission: "view" | "edit") {
    const scope = await authorize(target, permission);
    if (!(await projectExists(scope))) throw missingProject();
    return scope;
  }
  async function findMoved(scope: DocumentScope, id: string) {
    // URL から渡された ID は UUID とは限らない。
    if (![scope.projectId, id].every((value) => z.uuid().safeParse(value).success)) return undefined;
    return repository.transaction(scope, (tx) => tx.findMovedProject(id));
  }
  const read = (target: DocumentTarget) => open(target, "view");
  const edit = (target: DocumentTarget) => open(target, "edit");

  return {
    list: async (target: DocumentTarget) => repository.list(await read(target)),
    loadContents: async (target: DocumentTarget, ids: string[]) => repository.loadContents(await read(target), ids),
    listDeleted: async (target: DocumentTarget) => repository.listDeleted(await read(target)),
    listVersions: async (target: DocumentTarget, id: string, before?: number) => repository.listVersions(await read(target), id, before),
    getVersion: async (target: DocumentTarget, id: string, revision: number) => repository.getVersion(await read(target), id, revision),
    // 前に共有したリンクから開けるよう、別のプロジェクトへ移された文書の今の場所を返す。
    // 移したあとに元のプロジェクトが削除されていても探す。
    findMovedProject: async (target: DocumentTarget, id: string) => findMoved(await authorize(target, "view"), id),
    createFolder: async (target: DocumentTarget, parentId: string | null, name: string) =>
      repository.createFolder(await edit(target), parentId, name),
    renameFolder: async (target: DocumentTarget, id: string, name: string) => repository.renameFolder(await edit(target), id, name),
    deleteDocument: async (target: DocumentTarget, id: string) => repository.deleteDocument(await edit(target), id),

    async createDocument(target: DocumentTarget, folderId: string | null, title: string) {
      return repository.transaction(await edit(target), async (tx) => {
        await tx.lockPlacement();
        if (folderId && !(await tx.findFolder(folderId))) return null;
        const entry = await tx.insertDocument(folderId, title);
        if (!(await tx.insertVersion({
          documentId: entry.id, revision: entry.revision, title: entry.title, body: entry.body, editedBy: target.userId,
        }))) throw new Error("Initial document version already exists");
        return entry;
      });
    },

    async save(target: DocumentTarget, id: string, revision: number, requestId: string, content: DocumentContent): Promise<SaveDocumentResult> {
      const fingerprint = createHash("sha256").update(JSON.stringify([revision, content.title, content.body])).digest("hex");
      const scope = await authorize(target, "edit");
      if (!(await projectExists(scope))) {
        // 編集中に文書が移され、元のプロジェクトが削除されても、移動先へ保存できるようにする。
        const project = await findMoved(scope, id);
        if (!project) throw missingProject();
        return { status: "moved", project };
      }
      return repository.transaction(scope, async (tx) => {
        const locked = await tx.lockDocument(id);
        if (!locked) {
          const project = await tx.findMovedProject(id);
          return project ? { status: "moved", project } : { status: "missing" };
        }
        const current = withoutEditor(locked);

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

    async deleteFolder(target: DocumentTarget, id: string) {
      return repository.transaction(await edit(target), async (tx) => {
        await tx.lockPlacement();
        const folder = await tx.lockFolder(id);
        if (!folder) return "missing";
        if (await tx.hasChildFolder(id)) return "not-empty";
        const entries = await tx.lockFolderDocuments(id);
        if (entries.some((entry) => !entry.deletedAt)) return "not-empty";

        // 削除済みの文書は、あとで復元できるようプロジェクトの一番上へ移しておく。
        if (entries.length) await tx.relocateDeletedDocuments(id, null);
        await tx.removeFolder(id);
        return "deleted";
      });
    },

    async restoreDocument(target: DocumentTarget, id: string) {
      return repository.transaction(await edit(target), async (tx) => {
        await tx.lockPlacement();
        if (!(await tx.lockDeletedDocument(id))) return null;
        return { entry: await tx.markRestored(id) };
      });
    },

    async move(target: DocumentTarget, kind: DocumentKind, id: string, placement: DocumentPlacement) {
      return repository.transaction(await edit(target), async (tx) => {
        await tx.lockPlacement();
        const { projectId, parentId } = placement;
        if (projectId && projectId !== target.projectId) {
          return (await tx.moveToProject(kind, id, { projectId, parentId })) ? [] : null;
        }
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

    async restoreVersion(target: DocumentTarget, id: string, revision: number, source: number): Promise<SaveDocumentResult> {
      return repository.transaction(await edit(target), async (tx) => {
        const current = await tx.lockDocument(id);
        if (!current) return { status: "missing" };
        if (current.revision !== revision) return { status: "conflict", entry: withoutEditor(current) };
        const version = await tx.findVersion(id, source);
        if (!version) return { status: "missing" };

        await tx.insertVersion({
          documentId: id, revision, title: current.title, body: current.body, editedBy: current.updatedBy,
          message: "復元前の内容を保存",
        });
        const entry = await tx.updateContent(id, revision + 1, version);
        if (!(await tx.insertVersion({
          documentId: id, revision: entry.revision, ...version, editedBy: target.userId, restoredFromRevision: source, message: `版 ${source} を復元`,
        }))) throw new Error("Restored document version already exists");
        return { status: "saved", entry };
      });
    },

    async recordVersion(target: DocumentTarget, id: string, revision: number, message: string) {
      return repository.transaction(await edit(target), async (tx) => {
        const current = await tx.lockDocument(id);
        if (!current) return "missing";
        if (current.revision !== revision) return "conflict";
        const inserted = await tx.insertVersion({
          documentId: id, revision, message, title: current.title, body: current.body, editedBy: current.updatedBy,
        });
        return inserted ? "saved" : "unchanged";
      });
    },
  };
}
