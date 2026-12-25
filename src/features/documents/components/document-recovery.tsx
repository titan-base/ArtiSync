import { useState } from "react";
import type { DocumentEntry } from "@/server/domain/documents/documents";
import type { RecoveryRecord } from "../hooks/use-document-drafts";

export function DocumentRecovery({ saved, records, onRecover, onDiscard }: {
  // 文書が一覧から消えていて、比べる相手も保存先もないときは渡さない。
  saved?: DocumentEntry;
  records: readonly RecoveryRecord[];
  // 閲覧のみの人には渡さない。下書きの確認と破棄だけができる。
  onRecover?: (record: RecoveryRecord, expectedRevision: number) => void;
  onDiscard: (record: RecoveryRecord) => void;
}) {
  const [selected, setSelected] = useState("");
  const record = records.find((item) => item.key === selected);
  return (
    <section aria-label="復旧できる下書き" className="m-4 space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      <label className="grid gap-1 font-semibold">復旧できる下書き
        <select value={record?.key ?? ""} onChange={(event) => setSelected(event.target.value)}
          className="min-w-0 rounded border border-slate-300 bg-white px-2 py-1 font-normal">
          <option value="">{saved ? "比較する下書きを選択" : "確認する下書きを選択"}</option>
          {records.map((item) => <option key={item.key} value={item.key}>
            {item.draft.title} · {new Date(item.changedAt).toLocaleString("ja-JP")} · セッション {item.key.split("/").at(-1)?.slice(0, 8)}
          </option>)}
        </select>
      </label>
      {saved && !onRecover && <p>閲覧のみのため、下書きを文書に保存できません。必要な内容は、破棄する前にコピーしてください。</p>}
      {record && <>
        <div className={`grid gap-2 ${saved ? "sm:grid-cols-2" : ""}`}>
          {[...(saved ? [{ label: "保存済み", content: saved }] : []), { label: "下書き", content: record.draft }].map(({ label, content }) => (
            <section key={label} className="min-w-0 rounded border border-slate-200 bg-white p-2">
              <h3 className="break-all font-semibold">{label} · {content.title}</h3>
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all">{content.body}</pre>
            </section>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {saved && onRecover && <button type="button" className="rounded border px-2 py-1" onClick={() => onRecover(record, saved.revision)}>この下書きを復元して保存</button>}
          <button type="button" className="rounded border px-2 py-1 text-rose-700" onClick={() => {
            if (window.confirm("この復旧用の下書きを破棄しますか？")) onDiscard(record);
          }}>この下書きを破棄</button>
        </div>
      </>}
    </section>
  );
}
