import { useState } from "react";
import Link from "next/link";
import { discardStoredDraft, type StoredDocumentDraft } from "@/lib/document-draft-storage";

// unavailable は、ブラウザーの保存領域を読めず、下書きの有無を確かめられなかったとき。
export type DraftReview = { drafts: StoredDocumentDraft[]; unreadable: number; unavailable?: boolean };

const action = "rounded border border-slate-300 bg-white px-2 py-1 disabled:opacity-50";

// ログアウトの前に、残っている下書きを確認する欄。
// チームから外されたり文書が消えたりして元の画面を開けなくても、ここで内容を取り出せる。
export function SignOutDrafts({ review: { drafts, unreadable, unavailable }, disabled, onChange, onDiscardAll }: {
  review: DraftReview;
  disabled: boolean;
  // 下書きを破棄したあとに、一覧を読み直す。
  onChange: () => void;
  onDiscardAll: () => void;
}) {
  const [message, setMessage] = useState("");

  async function copy({ title, body }: StoredDocumentDraft) {
    try {
      await navigator.clipboard.writeText(body);
      setMessage(`「${title}」の本文をコピーしました。`);
    } catch {
      setMessage("コピーできませんでした。内容を開き、選択してコピーしてください。");
    }
  }

  function discard(draft: StoredDocumentDraft) {
    if (!window.confirm(`「${draft.title}」の下書きを破棄しますか？`)) return;
    try {
      setMessage(discardStoredDraft(draft) ? "" : "この下書きは別のタブで更新されました。内容を確認し直してください。");
    } catch {
      setMessage("下書きを破棄できませんでした。");
    }
    onChange();
  }

  return (
    <section aria-label="ログアウト前の下書き確認" className="mt-3 grid max-w-md gap-3 rounded-md border p-3 text-left text-sm">
      <p>{unavailable
        ? "ブラウザーの保存領域を読めず、未保存の下書きが残っているか確認できませんでした。"
        : "このブラウザーに未保存の下書きがあります。文書を開けないときは、必要な内容をコピーしてください。"}</p>
      {drafts.length > 0 && <ul className="grid max-h-96 gap-3 overflow-auto">
        {drafts.map((draft) => (
          <li key={draft.key} className="grid min-w-0 gap-2 rounded border border-slate-200 p-2">
            <details className="min-w-0">
              <summary className="cursor-pointer break-all">
                {draft.title || "無題"} · {new Date(draft.changedAt).toLocaleString("ja-JP")}
              </summary>
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all">{draft.body}</pre>
            </details>
            <div className="flex flex-wrap items-center gap-2">
              {draft.path && <Link href={draft.path} className="underline">文書を開く</Link>}
              <button type="button" disabled={disabled} className={action} onClick={() => void copy(draft)}>本文をコピー</button>
              <button type="button" disabled={disabled} className={`${action} text-rose-700`} onClick={() => discard(draft)}>破棄</button>
            </div>
          </li>
        ))}
      </ul>}
      {unreadable > 0 && <p>ほかに、壊れていて内容を読めない下書きが {unreadable} 件あります。</p>}
      {message && <p role="status">{message}</p>}
      <button type="button" disabled={disabled} onClick={onDiscardAll} className="text-left text-rose-700">
        {drafts.length > 1 ? "すべての下書きを破棄してログアウト" : "下書きを破棄してログアウト"}
      </button>
    </section>
  );
}
