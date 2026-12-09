import type { ReactNode } from "react";

const views = {
  outline: "目次", backlinks: "バックリンク", outgoing: "外向きリンク", tags: "タグ",
  properties: "全プロパティ", fileProperties: "文書プロパティ", pdf: "PDF プレビュー", history: "編集履歴",
} as const;
export type SideView = keyof typeof views;

export function DocumentSidePanel({ id, view, title, desktopOnly, documentOptions, documentId, onDocumentChange, onViewChange, onClose, children }: {
  id: string;
  view: SideView;
  title: string;
  desktopOnly?: boolean;
  documentOptions?: { id: string; title: string }[];
  documentId: string;
  onDocumentChange: (id: string) => void;
  onViewChange: (view: SideView) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside id={id} aria-labelledby={`${id}-heading`}
      className={`${desktopOnly ? "hidden lg:flex" : "flex"} h-[min(35dvh,40%)] min-h-0 shrink-0 flex-col border-t border-slate-200 bg-slate-50 lg:h-auto lg:w-60 lg:border-t-0 lg:border-l xl:w-72`}>
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0">
          <h2 id={`${id}-heading`} className="text-sm font-semibold">{views[view]}</h2>
          <p title={title} className="mt-1 truncate text-xs text-slate-600">{title}</p>
        </div>
        <button type="button" onClick={onClose}
          className="shrink-0 rounded-md px-2 py-1 text-xs text-slate-700 hover:bg-slate-200">閉じる</button>
      </header>
      <div className="flex shrink-0 flex-wrap gap-1 border-b border-slate-200 px-2 py-1.5" role="group" aria-label="右パネルの表示">
        {(Object.keys(views) as SideView[]).map((option) => (
          <button key={option} type="button" aria-pressed={view === option} onClick={() => onViewChange(option)}
            className="rounded-md px-2 py-1 text-xs text-slate-700 hover:bg-slate-200 aria-pressed:bg-violet-100 aria-pressed:text-violet-900">
            {views[option]}
          </button>
        ))}
      </div>
      {documentOptions && <label className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-3 py-2 text-xs">
        対象文書
        <select value={documentId} onChange={(event) => onDocumentChange(event.target.value)}
          className="min-w-0 flex-1 rounded border border-slate-300 bg-white p-1">
          {documentOptions.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}
        </select>
      </label>}
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-3">
        {children}
      </div>
    </aside>
  );
}
