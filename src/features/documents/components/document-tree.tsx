import { useState } from "react";
import { DocumentLink as Link } from "./document-link";
import type { DocumentListing, DocumentFolder } from "@/server/domain/documents/documents";
import { folderPath, getFolderTrail } from "../navigation/document-navigation";
import { documentMetadata } from "../markdown/document-metadata";
import { FolderMenu, type FolderAction } from "./folder-menu";
import { DocumentTreeFile, type DocumentFileAction } from "./document-tree-file";
import type { PlacementTarget } from "./document-placement-form";
import { DocumentTreePlacement, type PlaceDocument } from "./document-tree-placement";

const linkClass = "block break-all rounded-md px-2 py-1.5 hover:bg-slate-100 aria-[current=page]:bg-violet-100 aria-[current=page]:text-violet-700";

type TreeProps = {
  readOnly: boolean;
  folders: DocumentFolder[];
  entries: DocumentListing[];
  folderId: string | null;
  documentId?: string;
  rightDocumentId?: string;
  onSelectDocument?: DocumentFileAction;
  onOpenRight: DocumentFileAction;
  onRename: FolderAction;
  onDelete: FolderAction;
  onRenameDocument: DocumentFileAction;
  onDeleteDocument: DocumentFileAction;
  onPlace: (target: PlacementTarget) => void;
  onDropPlacement: PlaceDocument;
};

export function DocumentTree({ projectName, onCreate, onBodySearch, searchStatus, onRetrySearch, ...props }: TreeProps & {
  projectName: string;
  onCreate: (kind: "folder" | "document") => void;
  onBodySearch: (active: boolean) => void;
  searchStatus?: string;
  onRetrySearch?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [tagQuery, setTagQuery] = useState("");
  function updateQuery(value: string, tags = tagQuery) {
    setQuery(value);
    setTagQuery(tags);
    onBodySearch(Boolean(value.trim() || tags.trim()));
  }
  const keyword = query.trim().toLowerCase();
  const tags = tagQuery.toLowerCase().split(/\s+/).map((tag) => tag.replace(/^#/, "")).filter(Boolean);
  const searching = Boolean(keyword || tags.length);
  const activeFolderIds = new Set(getFolderTrail(props.folders, props.folderId).map((folder) => folder.id));
  const matches = searching && props.entries.filter(({ title, body }) => {
    if (keyword && !title.toLowerCase().includes(keyword) && !body?.toLowerCase().includes(keyword)) return false;
    if (!tags.length) return true;
    if (body === undefined) return false;
    const metadata = documentMetadata(body);
    return tags.every((tag) => metadata.tags.has(tag));
  });

  return (
    <div className="space-y-4 text-sm">
      {!props.readOnly && <div className="flex flex-wrap gap-2">
        <button onClick={() => onCreate("document")} className="rounded-md bg-violet-700 px-2 py-1.5 font-semibold text-white">＋ 文書</button>
          <button onClick={() => {
            updateQuery("", "");
            onCreate("folder");
          }} className="rounded-md border border-slate-300 px-2 py-1.5">＋ フォルダ</button>
      </div>}
      <input type="search" aria-label="文書を検索" placeholder="タイトル・本文を検索" value={query}
        onChange={(event) => updateQuery(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" />
      <input type="search" aria-label="文書をタグで絞り込む" placeholder="タグで絞り込み（空白で区切る）" value={tagQuery}
        onChange={(event) => updateQuery(query, event.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" />
      {searching && searchStatus && <p role="status" className="text-slate-600">{searchStatus}
        {onRetrySearch && <button type="button" onClick={onRetrySearch} className="ml-2 underline">再試行</button>}
      </p>}
      <nav aria-label="文書ツリー">
        {matches ? (
          matches.length ? (
            <ul className="space-y-1">
              {matches.map((entry) => (
                <li key={entry.id}>
                  <DocumentTreeFile entry={entry} active={props.documentId === entry.id} openOnRight={props.rightDocumentId === entry.id}
                    onSelectDocument={props.onSelectDocument} onOpenRight={props.onOpenRight} onRename={props.onRenameDocument} onDelete={props.onDeleteDocument}
                    onPlace={(item) => props.onPlace({ kind: "entries", item })} readOnly={props.readOnly} />
                  <p className="px-2 text-xs text-slate-500">
                    {getFolderTrail(props.folders, entry.folderId).map((folder) => folder.name).join(" / ") || projectName}
                  </p>
                  {keyword && <MatchExcerpt body={entry.body ?? ""} keyword={keyword} />}
                </li>
              ))}
            </ul>
          ) : !searchStatus && <p role="status" className="text-slate-700">一致する文書がありません。 <button className="underline" onClick={() => updateQuery("", "")}>解除</button></p>
        ) : (
          <>
            <DocumentTreePlacement kind="folders" id={null} parentId={null} disabled={props.readOnly} onDropPlacement={props.onDropPlacement}>
              <Link href={folderPath(null)} className={linkClass} aria-current={props.folderId === null && !props.documentId ? "page" : undefined}>{projectName}</Link>
            </DocumentTreePlacement>
            <TreeBranch {...props} parentId={null} activeFolderIds={activeFolderIds} />
          </>
        )}
      </nav>
    </div>
  );
}

function TreeBranch({ parentId, activeFolderIds, ...props }: TreeProps & {
  parentId: string | null;
  activeFolderIds: Set<string>;
}) {
  const childFolders = props.folders.filter((folder) => folder.parentId === parentId);
  const childEntries = props.entries.filter((entry) => entry.folderId === parentId);
  if (!childFolders.length && !childEntries.length) return null;

  return (
    <ul className="ml-2 border-l border-slate-200 pl-2">
      {childFolders.map((folder) => (
        <FolderBranch key={folder.id} {...props} folder={folder} activeFolderIds={activeFolderIds} />
      ))}
      {childEntries.map((entry) => (
        <li key={entry.id}>
          <DocumentTreePlacement kind="entries" id={entry.id} parentId={parentId} disabled={props.readOnly} onDropPlacement={props.onDropPlacement}>
            <DocumentTreeFile entry={entry} active={props.documentId === entry.id} openOnRight={props.rightDocumentId === entry.id}
              onSelectDocument={props.onSelectDocument} onOpenRight={props.onOpenRight} onRename={props.onRenameDocument} onDelete={props.onDeleteDocument}
              onPlace={(item) => props.onPlace({ kind: "entries", item })} readOnly={props.readOnly} />
          </DocumentTreePlacement>
        </li>
      ))}
    </ul>
  );
}

function FolderBranch({ folder, activeFolderIds, ...props }: TreeProps & {
  folder: DocumentFolder;
  activeFolderIds: Set<string>;
}) {
  const [override, setOverride] = useState<boolean>();
  const expanded = override ?? activeFolderIds.has(folder.id);
  const expandable = props.folders.some((child) => child.parentId === folder.id) || props.entries.some((entry) => entry.folderId === folder.id);
  return (
    <li>
      <DocumentTreePlacement kind="folders" id={folder.id} parentId={folder.parentId} disabled={props.readOnly} onDropPlacement={props.onDropPlacement}>
        <FolderRow folder={folder} readOnly={props.readOnly} active={folder.id === props.folderId && !props.documentId}
          onRename={props.onRename} onDelete={props.onDelete} onPlace={(item) => props.onPlace({ kind: "folders", item })}
          expanded={expandable ? expanded : undefined} onToggle={() => setOverride(!expanded)} />
      </DocumentTreePlacement>
      {expanded && <TreeBranch {...props} parentId={folder.id} activeFolderIds={activeFolderIds} />}
    </li>
  );
}

function FolderRow({ folder, readOnly, active, onRename, onDelete, onPlace, expanded, onToggle }: {
  folder: DocumentFolder;
  readOnly: boolean;
  active: boolean;
  onRename: FolderAction;
  onDelete: FolderAction;
  onPlace?: FolderAction;
  expanded?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div className="flex items-center">
      {expanded === undefined ? <span className="w-5 shrink-0" /> : (
        <button type="button" className="w-5 shrink-0 rounded text-slate-500 hover:bg-slate-200"
          aria-label={`${folder.name}の配下`} aria-expanded={expanded} onClick={onToggle}>
          {expanded ? "▾" : "▸"}
        </button>
      )}
      <Link href={folderPath(folder.id)} className={`${linkClass} min-w-0 flex-1 truncate`} title={folder.name} aria-current={active ? "page" : undefined}>
        {folder.name}
      </Link>
      {!readOnly && <FolderMenu folder={folder} onRename={onRename} onDelete={onDelete} onPlace={onPlace} />}
    </div>
  );
}

function MatchExcerpt({ body, keyword }: { body: string; keyword: string }) {
  const index = body.toLowerCase().indexOf(keyword);
  if (index < 0) return null;
  const start = Math.max(0, index - 24);
  const end = Math.min(body.length, index + keyword.length + 36);
  return <p className="break-all px-2 text-xs text-slate-700">{start > 0 ? "…" : ""}{body.slice(start, end)}{end < body.length ? "…" : ""}</p>;
}
