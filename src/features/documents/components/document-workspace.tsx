import { useState, type ReactNode } from "react";
import type { DocumentListing, DocumentFolder } from "@/server/domain/documents/documents";
import type { Pane } from "../navigation/document-pane-state";
import { DocumentTree } from "./document-tree";
import type { FolderAction } from "./folder-menu";
import type { DocumentFileAction } from "./document-tree-file";
import type { PlacementTarget } from "./document-placement-form";
import type { PlaceDocument } from "./document-tree-placement";

export function DocumentWorkspace({ projectName, readOnly, folders, entries, folderId, documentId, rightDocumentId, rightPane, sidePanel, sideControls, tabs, rightTabs, activePane, onActivate, onBodySearch, searchStatus, onRetrySearch, onSelectDocument, onOpenRight, onCreate, onRename, onDelete, onRenameDocument, onDeleteDocument, onPlace, onDropPlacement, children }: {
  projectName: string;
  readOnly: boolean;
  folders: DocumentFolder[];
  entries: DocumentListing[];
  folderId: string | null;
  documentId?: string;
  rightDocumentId?: string;
  rightPane?: ReactNode;
  sidePanel?: ReactNode;
  sideControls?: ReactNode;
  tabs?: ReactNode;
  rightTabs?: ReactNode;
  activePane: Pane;
  onActivate: (pane: Pane) => void;
  onBodySearch: (active: boolean) => void;
  searchStatus?: string;
  onRetrySearch?: () => void;
  onSelectDocument?: DocumentFileAction;
  onOpenRight: DocumentFileAction;
  onCreate: (kind: "folder" | "document") => void;
  onRename: FolderAction;
  onDelete: FolderAction;
  onRenameDocument: DocumentFileAction;
  onDeleteDocument: DocumentFileAction;
  onPlace: (target: PlacementTarget) => void;
  onDropPlacement: PlaceDocument;
  children: ReactNode;
}) {
  const [showTree, setShowTree] = useState<boolean>();

  function paneProps(pane: Pane) {
    return {
      onPointerDownCapture: () => onActivate(pane),
      onFocusCapture: () => onActivate(pane),
      className: "flex min-h-0 min-w-0 flex-1 flex-col bg-white " +
        (rightPane ? activePane === pane ? "border-t-2 border-t-violet-500" : "border-t-2 border-t-transparent" : ""),
    };
  }

  return (
    <>
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1 text-sm">
        <button type="button" aria-expanded={showTree === true} aria-controls="documents-tree"
          className="rounded px-2 py-1 hover:bg-slate-200 lg:hidden" onClick={() => setShowTree(showTree !== true)}>ファイル</button>
        <button type="button" aria-expanded={showTree !== false} aria-controls="documents-tree"
          className="hidden rounded px-2 py-1 hover:bg-slate-200 lg:block" onClick={() => setShowTree(showTree === false)}>▥ ファイル</button>
        {sideControls}
      </div>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside id="documents-tree" aria-label="フォルダと文書" className={`${showTree === undefined ? "hidden lg:block" : showTree ? "block" : "hidden"} max-h-[35dvh] min-w-0 shrink-0 overflow-y-auto overscroll-contain border-b border-slate-200 bg-slate-50 p-3 lg:max-h-none lg:w-56 lg:border-r lg:border-b-0 xl:w-68`}>
          <h2 className="mb-3 px-2 text-sm font-semibold text-slate-800">ファイル</h2>
          <DocumentTree projectName={projectName} readOnly={readOnly} folders={folders} entries={entries} folderId={folderId} documentId={documentId}
            onBodySearch={onBodySearch} searchStatus={searchStatus} onRetrySearch={onRetrySearch}
            rightDocumentId={rightDocumentId} onSelectDocument={onSelectDocument} onOpenRight={onOpenRight}
            onCreate={onCreate} onRename={onRename} onDelete={onDelete}
            onRenameDocument={onRenameDocument} onDeleteDocument={onDeleteDocument} onPlace={onPlace} onDropPlacement={onDropPlacement} />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className={`min-h-0 min-w-0 flex-1 ${rightPane ? "grid grid-rows-2 divide-y divide-slate-200 md:grid-cols-2 md:grid-rows-1 md:divide-x md:divide-y-0" : "flex"}`}>
              <div {...paneProps("left")}>
                {tabs}
                {documentId ? children : <div className="overflow-y-auto overscroll-contain p-5 sm:p-8">{children}</div>}
              </div>
              {rightPane && <div {...paneProps("right")}>
                {rightTabs}
                {rightPane}
              </div>}
            </div>
          </div>
          {sidePanel}
        </div>
      </div>
    </>
  );
}
