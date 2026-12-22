import type { TableAction } from "../markdown/table/markdown-table";

const actions = [
  ["add-row-above", "上に行を追加"],
  ["add-row", "下に行を追加"],
  ["duplicate-row", "行を複製"],
  ["move-row-up", "行を上に移動"],
  ["move-row-down", "行を下に移動"],
  ["delete-row", "行を削除"],
  ["add-column-left", "左に列を追加"],
  ["add-column", "右に列を追加"],
  ["duplicate-column", "列を複製"],
  ["move-column-left", "列を左に移動"],
  ["move-column-right", "列を右に移動"],
  ["delete-column", "列を削除"],
  ["sort-ascending", "列で昇順に並べ替え"],
  ["sort-descending", "列で降順に並べ替え"],
  ["align-left", "列を左揃え"],
  ["align-center", "列を中央揃え"],
  ["align-right", "列を右揃え"],
] as const;

export function MarkdownTableMenu({ onEdit }: { onEdit: (action: TableAction) => void }) {
  return (
    <details className="relative">
      <summary className="cursor-pointer rounded px-2 py-1 text-xs text-violet-700 hover:bg-violet-50">表の編集</summary>
      <div className="absolute z-10 mt-1 grid max-h-64 w-44 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-md">
        {actions.map(([action, label]) => (
          <button type="button" key={action} onMouseDown={(event) => event.preventDefault()} onClick={(event) => {
            event.currentTarget.closest("details")?.removeAttribute("open");
            onEdit(action);
          }} className="rounded px-2 py-1 text-left text-xs hover:bg-violet-50">{label}</button>
        ))}
      </div>
    </details>
  );
}
