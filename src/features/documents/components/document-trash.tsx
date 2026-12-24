import { useState } from "react";
import type { DocumentEntry } from "@/server/domain/documents/documents";
import type { DocumentRequest } from "../api/documents-api";

export function DocumentTrash({ request, readOnly, onRestore }: {
  request: DocumentRequest;
  readOnly?: boolean;
  onRestore: (entry: DocumentEntry) => void;
}) {
  const [items, setItems] = useState<Array<Pick<DocumentEntry, "id" | "title" | "folderId">>>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setPending(true);
    setError("");
    try {
      const { data } = await request("/trash");
      setItems(data);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "削除済み文書を取得できませんでした。");
    } finally {
      setPending(false);
    }
  }

  async function restore(id: string) {
    setPending(true);
    setError("");
    try {
      const { data } = await request(`/trash/${id}`, { method: "POST", body: "{}" });
      onRestore(data.entry);
      setItems((previous) => previous?.filter((item) => item.id !== id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "文書を復元できませんでした。");
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-label="削除済み文書" className="mt-5 text-sm">
      <button onClick={load} disabled={pending} className="rounded-lg border border-slate-300 bg-white px-3 py-2">
        {pending ? "処理中…" : items ? "削除済み文書を更新" : "削除済み文書を表示"}
      </button>
      {error && <p role="alert" className="mt-2 text-rose-700">{error}</p>}
      {items && (items.length ? (
        <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white px-3">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2">
              <span className="break-all">{item.title}</span>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {!readOnly && <button onClick={() => restore(item.id)}
                  disabled={pending}
                  className="shrink-0 px-2 py-1 text-violet-700 disabled:opacity-50">復元</button>}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-slate-600">削除済みの文書はありません。</p>)}
    </section>
  );
}
