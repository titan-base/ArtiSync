import { useEffect, useId, useRef } from "react";
import type { Board, Idea } from "@/lib/ideas";

export function IdeaConflict({ draft, latest, board, canEdit, busy, resolve }: {
  draft: Idea; latest?: Idea; board?: Board; canEdit: boolean; busy?: boolean; resolve: (keep: boolean) => void;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  function details(label: string, node: Idea) {
    return <section className="min-w-0 whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-4">
      <h3 className="mb-3 font-semibold">{label}</h3>
      <dl>{[
        ["タイトル", node.title], ["内容", node.body || "なし"], ["分類", node.category || "未分類"],
        ["グループ", node.group ? board?.groups.find(g => g.id === node.group)?.name ?? "削除済み" : "なし"],
      ].map(([name, value]) => <div key={name} className="mb-2"><dt className="text-xs text-slate-500">{name}</dt><dd>{value}</dd></div>)}</dl>
    </section>;
  }
  return <dialog ref={ref} aria-labelledby={titleId} className="idea-dialog" style={{ width: "min(680px,94vw)" }}
    onCancel={e => e.preventDefault()}>
    <h2 id={titleId}>{latest ? "同じアイデアが更新されました" : "編集中のアイデアが削除されました"}</h2>
    {board && <p className="mb-3">{board.name}</p>}
    <div className="grid gap-3 sm:grid-flow-col sm:auto-cols-fr">
      {latest && details("最新版", latest)}{details("自分の入力", draft)}
    </div>
    <div className="mt-4 flex flex-wrap justify-end gap-2">
      <button onClick={() => resolve(false)}>自分の変更を破棄</button>
      {canEdit && <button className="primary" disabled={busy} onClick={() => resolve(true)}>
        {busy ? "最新状態を確認中…" : latest ? "最新版に反映（自分の入力で上書き）" : "新しいアイデアとして追加"}
      </button>}
    </div>
  </dialog>;
}
