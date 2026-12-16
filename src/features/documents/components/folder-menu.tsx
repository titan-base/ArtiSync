import type { DocumentFolder } from "@/server/domain/documents/documents";

export type FolderAction = (folder: DocumentFolder) => void;

export function FolderMenu({ folder, onRename, onDelete, onPlace }: {
  folder: DocumentFolder;
  onRename: FolderAction;
  onDelete: FolderAction;
  onPlace?: FolderAction;
}) {
  return (
    <details className="relative">
      <summary aria-label={`${folder.name}の操作`} className="cursor-pointer list-none rounded-md px-2 py-1.5 hover:bg-slate-100">⋯</summary>
      <div className="absolute right-0 z-10 grid min-w-max rounded-md border border-slate-300 bg-white p-1 shadow-sm">
        <button className="rounded px-3 py-2 text-left hover:bg-slate-100" onClick={(event) => {
          event.currentTarget.closest("details")?.removeAttribute("open");
          onRename(folder);
        }}>名前を変更</button>
        {onPlace && <button type="button" className="rounded px-3 py-2 text-left hover:bg-slate-100" onClick={(event) => {
          event.currentTarget.closest("details")?.removeAttribute("open");
          onPlace(folder);
        }}>移動・並び替え</button>}
        <button className="rounded px-3 py-2 text-left text-rose-700 hover:bg-rose-50" onClick={(event) => {
          event.currentTarget.closest("details")?.removeAttribute("open");
          onDelete(folder);
        }}>削除</button>
      </div>
    </details>
  );
}
