import { useRef } from "react";
import type { DocumentSummary } from "@/server/domain/documents/documents";
import { entryPath } from "../navigation/document-navigation";
import { DocumentLink } from "./document-link";

export type DocumentFileAction = (entry: DocumentSummary) => void;

export function DocumentTreeFile({ entry, active, openOnRight, readOnly, onSelectDocument, onOpenRight, onRename, onDelete, onPlace }: {
  entry: DocumentSummary;
  active: boolean;
  openOnRight: boolean;
  readOnly: boolean;
  onSelectDocument?: DocumentFileAction;
  onOpenRight: DocumentFileAction;
  onRename: DocumentFileAction;
  onDelete: DocumentFileAction;
  onPlace?: DocumentFileAction;
}) {
  const menu = useRef<HTMLDetailsElement>(null);

  return (
    <div className="flex min-w-0 items-center">
      <DocumentLink href={entryPath(entry.id)} aria-current={active ? "page" : undefined}
        onSelectDocument={onSelectDocument && (() => onSelectDocument(entry))}
        onContextMenu={(event) => {
          if (!menu.current) return;
          event.preventDefault();
          menu.current.open = true;
          menu.current.querySelector("summary")?.focus();
        }}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-slate-100 aria-[current=page]:bg-violet-100 aria-[current=page]:font-medium aria-[current=page]:text-violet-900">
        <span aria-hidden="true" className="h-3.5 w-2.5 shrink-0 rounded-sm border border-current opacity-60" />
        <span className="truncate" title={entry.title}>{entry.title}</span>
      </DocumentLink>
      {openOnRight && <span className="shrink-0 text-xs text-violet-700">右</span>}
      {!(readOnly && openOnRight) && <details ref={menu} className="relative">
        <summary aria-label={`${entry.title}の操作`} className="cursor-pointer list-none rounded-md px-2 py-1 hover:bg-slate-200">⋯</summary>
        <div className="absolute right-0 z-10 grid min-w-max rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
          {!openOnRight && <button type="button" className="rounded px-3 py-2 text-left hover:bg-slate-100" onClick={() => {
            menu.current?.removeAttribute("open");
            onOpenRight(entry);
          }}>右側に開く</button>}
          {!readOnly && <><button type="button" className="rounded px-3 py-2 text-left hover:bg-slate-100" onClick={() => {
            menu.current?.removeAttribute("open");
            onRename(entry);
          }}>名前を変更</button>
          {onPlace && <button type="button" className="rounded px-3 py-2 text-left hover:bg-slate-100" onClick={() => {
            menu.current?.removeAttribute("open");
            onPlace(entry);
          }}>移動・並び替え</button>}
          <button type="button" className="rounded px-3 py-2 text-left text-rose-700 hover:bg-rose-50" onClick={() => {
            menu.current?.removeAttribute("open");
            onDelete(entry);
          }}>削除</button></>}
        </div>
      </details>}
    </div>
  );
}
