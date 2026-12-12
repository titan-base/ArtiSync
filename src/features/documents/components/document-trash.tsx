import { useState } from "react";
import type { DocumentEntry, DocumentFolder } from "@/server/domain/documents/documents";
import { requestDocuments } from "../api/documents-api";

export function DocumentTrash({ vaults, onRestore }: {
  vaults: DocumentFolder[];
  onRestore: (entry: DocumentEntry, vault?: DocumentFolder) => void;
}) {
  const [items, setItems] = useState<Array<Pick<DocumentEntry, "id" | "title" | "folderId">>>();
  const [destinations, setDestinations] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setPending(true);
    setError("");
    try {
      const { data } = await requestDocuments("/trash");
      setItems(data);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "削除済み文書を取得できませんでした。");
    } finally {
      setPending(false);
    }
  }

  async function restore(id: string, folderId: string | null) {
    const vaultId = folderId ? undefined : vaults.find((vault) => vault.id === destinations[id])?.id;
    setPending(true);
    setError("");
    try {
      const { data } = await requestDocuments(`/trash/${id}`, { method: "POST", body: JSON.stringify({ vaultId }) });
      onRestore(data.entry, data.vault);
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
                {!item.folderId && (
                  <select aria-label={`${item.title}の復元先`} value={vaults.find((vault) => vault.id === destinations[item.id])?.id ?? ""}
                    onChange={(event) => setDestinations((previous) => ({ ...previous, [item.id]: event.target.value }))}
                    className="rounded-md border border-slate-300 px-2 py-1">
                    <option value="">「復元した文書」保管庫へ復元</option>
                    {vaults.map((vault) => <option key={vault.id} value={vault.id}>{vault.name}</option>)}
                  </select>
                )}
                <button onClick={() => restore(item.id, item.folderId)}
                  disabled={pending}
                  className="shrink-0 px-2 py-1 text-violet-700 disabled:opacity-50">復元</button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-slate-600">削除済みの文書はありません。</p>)}
    </section>
  );
}
