import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { DocumentContent, DocumentEntry, DocumentVersionSummary } from "@/server/domain/documents/documents";
import type { DocumentRequest } from "../api/documents-api";
import { DocumentDiff } from "./document-diff";
import { MarkdownPreview } from "./markdown-preview";

const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" });

export function historyRecordResult(recorded: boolean | undefined, message: string) {
  return recorded === false
    ? { message, error: "この版はすでに記録されています。" }
    : { message: "", error: "" };
}

export function resolveHistoryComparison(comparison: string, versions?: DocumentVersionSummary[], activeRevision?: number) {
  if (comparison === "previous" || comparison === "saved") return comparison;
  const revision = Number(comparison);
  return revision !== activeRevision && versions?.some((version) => version.revision === revision)
    ? comparison : "previous";
}

export function DocumentHistory({ request, readOnly, entry, draft, onRestore, onRefreshDocument }: {
  request: DocumentRequest;
  readOnly?: boolean;
  entry: DocumentEntry;
  draft?: DocumentContent;
  onRestore: (entry: DocumentEntry) => void;
  onRefreshDocument: () => Promise<void>;
}) {
  const id = entry.id;
  const [page, setPage] = useState<{ items: DocumentVersionSummary[]; lookahead?: DocumentVersionSummary }>();
  const versions = page?.items;
  const lookahead = page?.lookahead;
  const loadMoreController = useRef<AbortController | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [contents, setContents] = useState<Record<number, DocumentContent>>({});
  const [contentError, setContentError] = useState("");
  const [activeRevision, setActiveRevision] = useState<number>();
  const [comparison, setComparison] = useState("previous");
  const [message, setMessage] = useState("");
  const [recording, setRecording] = useState(false);
  const [recordError, setRecordError] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const current = draft ?? entry;
  const latestRevision = versions?.[0]?.revision;
  const latest = latestRevision === undefined ? undefined : contents[latestRevision];
  const baselineReady = Boolean(versions && (latestRevision === undefined || latest));
  const activeIndex = versions?.findIndex((version) => version.revision === activeRevision) ?? -1;
  const active = activeIndex >= 0 ? versions?.[activeIndex] : undefined;
  const activeContent = active ? contents[active.revision] : undefined;
  const predecessor = active ? versions?.[activeIndex + 1] ?? lookahead : undefined;
  const effectiveComparison = resolveHistoryComparison(comparison, versions, active?.revision);
  const comparisonRevision = !active || effectiveComparison === "saved" ? undefined
    : effectiveComparison === "previous" ? predecessor?.revision : Number(effectiveComparison);
  const comparisonContent = effectiveComparison === "saved" ? entry
    : comparisonRevision === undefined ? undefined : contents[comparisonRevision];
  const versionKey = [...new Set([latestRevision, active?.revision, comparisonRevision])]
    .filter((revision): revision is number => revision !== undefined && !contents[revision]).join(",");
  const canRecord = Boolean(versions) && latestRevision !== entry.revision && !draft && !pending &&
    !error && !recording && !loadingMore && Boolean(message.trim());
  const rememberVersions = useEffectEvent((results: ReadonlyArray<readonly [string, DocumentContent]>) => {
    const keep = [latestRevision, active?.revision, comparisonRevision];
    setContents((previous) => ({
      ...Object.fromEntries(keep.flatMap((revision) =>
        revision !== undefined && previous[revision] ? [[revision, previous[revision]]] : [])),
      ...Object.fromEntries(results),
    }));
  });

  useEffect(() => {
    const controller = new AbortController();
    request(`/${id}/versions`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    }).then(({ data }) => {
      if (!controller.signal.aborted) setPage(data);
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      setError(failure instanceof Error ? failure.message : "履歴の取得に失敗しました。");
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => {
      controller.abort();
      loadMoreController.current?.abort();
      loadMoreController.current = null;
      setLoadingMore(false);
    };
  }, [request, id, refresh]);

  useEffect(() => {
    if (!versionKey) return;
    const controller = new AbortController();
    void Promise.all(versionKey.split(",").map(async (revision) => {
      const { data } = await request(`/${id}/versions/${revision}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      return [revision, data] as const;
    })).then((results) => {
      if (!controller.signal.aborted) rememberVersions(results);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setContentError(failure instanceof Error ? failure.message : "版の本文を取得できませんでした。");
    });
    return () => controller.abort();
  }, [request, id, versionKey, refresh]);

  function cancelLoadMore() {
    loadMoreController.current?.abort();
    loadMoreController.current = null;
    setLoadingMore(false);
  }

  function refreshHistory() {
    cancelLoadMore();
    setPending(true);
    setError("");
    setContentError("");
    setRefresh((previous) => previous + 1);
  }

  async function refreshDocumentAndHistory() {
    cancelLoadMore();
    setPending(true);
    setRecordError("");
    try {
      await onRefreshDocument();
      refreshHistory();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "最新の文書を取得できませんでした。");
      setPending(false);
    }
  }

  async function loadMore() {
    const cursor = versions?.at(-1)?.revision;
    if (!cursor || loadMoreController.current || pending) return;
    const controller = new AbortController();
    loadMoreController.current = controller;
    setLoadingMore(true);
    try {
      const { data } = await request(`/${id}/versions?before=${cursor}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (controller.signal.aborted) return;
      setPage((previous) => !controller.signal.aborted && previous?.items.at(-1)?.revision === cursor
        ? { items: [...previous.items, ...data.items], lookahead: data.lookahead } : previous);
    } catch (failure) {
      if (!controller.signal.aborted) setContentError(failure instanceof Error ? failure.message : "以前の履歴を取得できませんでした。");
    } finally {
      if (loadMoreController.current === controller) {
        loadMoreController.current = null;
        setLoadingMore(false);
      }
    }
  }

  async function record() {
    if (!canRecord) return;
    setRecording(true);
    setRecordError("");
    try {
      const { status, data } = await request(`/${id}/versions`, {
        method: "POST", signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ revision: entry.revision, message: message.trim() }),
      });
      if (status === 409) {
        await refreshDocumentAndHistory();
        setRecordError(data.error);
        return;
      }
      const result = historyRecordResult(data?.recorded, message);
      if (result.error) {
        refreshHistory();
        setRecordError(result.error);
        return;
      }
      setMessage(result.message);
      setActiveRevision(entry.revision);
      refreshHistory();
    } catch (failure) {
      setRecordError(failure instanceof Error ? failure.message : "変更を記録できませんでした。");
    } finally {
      setRecording(false);
    }
  }

  async function restore(source: number) {
    if (draft || recording || pending || !window.confirm(`版 ${source} の内容を現在の文書に復元しますか？`)) return;
    setRecording(true);
    setRecordError("");
    try {
      const { status, data } = await request(`/${id}/versions/restore`, {
        method: "POST", signal: AbortSignal.timeout(15_000), body: JSON.stringify({ revision: entry.revision, source }),
      });
      if (status === 409) {
        await refreshDocumentAndHistory();
        setRecordError("別の画面で文書が更新されました。最新版を確認してからもう一度復元してください。");
        return;
      }
      onRestore(data);
      setActiveRevision(data.revision);
      setComparison("previous");
      refreshHistory();
    } catch (failure) {
      setRecordError(failure instanceof Error ? failure.message : "版を復元できませんでした。");
    } finally {
      setRecording(false);
    }
  }

  return (
    <section className="min-w-0 space-y-3" aria-label="編集履歴">
      {!readOnly && <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void record(); }}>
        <label className="block text-sm font-semibold">変更メッセージ
          <textarea readOnly={recording} value={message} onChange={(event) => setMessage(event.target.value)} maxLength={240} rows={2}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void record();
              }
            }} className="mt-1 block w-full rounded-md border border-slate-300 bg-white p-2 font-normal"
            placeholder="例：設定手順を追記" />
        </label>
        <button disabled={!canRecord} className="w-full rounded-md bg-violet-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {recording ? "記録中…" : "変更を記録"}
        </button>
        {draft && <p role="status" className="text-xs text-slate-600">自動保存が完了すると記録できます。</p>}
        {recordError && <p role="alert" className="text-sm text-rose-700">{recordError}</p>}
      </form>}
      {!readOnly && baselineReady && <details open={!active} className="space-y-2 rounded-md border border-slate-200 bg-white p-2">
        <summary className="cursor-pointer text-sm font-semibold">未記録の変更</summary>
        <DocumentDiff before={latest} after={{ ...current, title: current.title.trim() }} />
      </details>}
      <button onClick={() => void refreshDocumentAndHistory()} disabled={pending || loadingMore || recording} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
        {pending ? "読み込み中…" : "履歴を更新"}
      </button>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {contentError ? <p role="alert" className="text-sm text-rose-700">{contentError}</p>
        : versionKey && <p role="status" className="text-sm text-slate-600">版の本文を読み込み中…</p>}
      {versions && (
        <ul className="space-y-1">
          {versions.map((version) => (
            <li key={version.revision}>
              <button onClick={() => {
                setContentError("");
                setComparison("previous");
                setActiveRevision(active?.revision === version.revision ? undefined : version.revision);
              }}
                aria-pressed={active?.revision === version.revision}
                className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-100 aria-pressed:bg-violet-100">
                <span className="block whitespace-pre-wrap break-words font-medium">{version.message ?? (version.revision === 1 ? "文書を作成" : "保存した版")}</span>
                <span className="text-xs text-slate-500">版 {version.revision} · <time dateTime={version.createdAt}>{dateFormat.format(new Date(version.createdAt))}</time>{version.editorName && ` · ${version.editorName}`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {lookahead && <button type="button" disabled={loadingMore || pending || recording} onClick={() => void loadMore()}
        className="rounded-md border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">
        {loadingMore ? "読み込み中…" : "以前の履歴を読み込む"}
      </button>}
      {active && activeContent && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2">
          <h3 className="text-sm font-semibold">版 {active.revision} の差分</h3>
          <label className="block text-sm">比較先
            <select value={effectiveComparison} onChange={(event) => { setContentError(""); setComparison(event.target.value); }}
              className="ml-2 max-w-full rounded border border-slate-300 p-1">
              <option value="previous">直前の版</option>
              <option value="saved">現在の保存済み本文</option>
              {versions?.filter((version) => version.revision !== active.revision).map((version) =>
                <option key={version.revision} value={version.revision}>版 {version.revision}</option>)}
            </select>
          </label>
          {(comparisonRevision === undefined || comparisonContent) &&
            <DocumentDiff before={comparisonContent} after={activeContent} />}
          {!readOnly && <button type="button" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50"
            disabled={Boolean(draft) || pending || recording || Boolean(error)}
            onClick={() => void restore(active.revision)}>この版を復元</button>}
          <details>
            <summary className="cursor-pointer text-sm">この版の全文</summary>
            <h4 className="break-all font-semibold">{active.title}</h4>
            <MarkdownPreview body={activeContent.body} />
          </details>
        </div>
      )}
    </section>
  );
}
