import { useEffect, useRef, useState } from "react";
import type { EmbeddedDocument } from "../markdown/markdown-embedded-content";
import { renderDocumentPdf } from "../pdf/document-pdf";
import { MarkdownPreview } from "./markdown-preview";

type PdfResult = { title: string; body: string; embedRevisionKey: string; url?: string; error?: string };

export function DocumentPdfPanel({ id, title, body, embedDocuments, embedRevisionKey }: EmbeddedDocument & {
  embedDocuments: readonly EmbeddedDocument[];
  embedRevisionKey: string;
}) {
  const source = useRef<HTMLElement>(null);
  const [result, setResult] = useState<PdfResult>();
  const [attempt, setAttempt] = useState(0);
  const current = result?.title === title && result.body === body && result.embedRevisionKey === embedRevisionKey ? result : undefined;

  useEffect(() => {
    if (!source.current) return;
    const element = source.current;
    let timer: number;
    let active: AbortController | undefined;
    function schedule() {
      window.clearTimeout(timer);
      active?.abort();
      timer = window.setTimeout(() => {
        const controller = new AbortController();
        active = controller;
        void renderDocumentPdf(element, title, controller.signal).then((blob) => {
          if (!controller.signal.aborted) setResult({ title, body, embedRevisionKey, url: URL.createObjectURL(blob) });
        }).catch(() => {
          if (!controller.signal.aborted) setResult({ title, body, embedRevisionKey, error: "PDF を作成できませんでした。" });
        });
      }, 350);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    const mutations = new MutationObserver(schedule);
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
    element.addEventListener("load", schedule, true);
    schedule();
    return () => {
      observer.disconnect();
      mutations.disconnect();
      element.removeEventListener("load", schedule, true);
      window.clearTimeout(timer);
      active?.abort();
    };
  }, [title, body, embedRevisionKey, attempt]);

  useEffect(() => {
    const url = result?.url;
    return () => {
      if (!url) return;
      URL.revokeObjectURL(url);
      setResult((previous) => previous?.url === url ? undefined : previous);
    };
  }, [result?.url]);

  return (
    <div className="space-y-3">
      <div aria-hidden="true" inert className="pointer-events-none fixed top-0 left-[-10000px] w-[688px]">
        <article ref={source} style={{ fontFamily: "system-ui, sans-serif" }}
          className="bg-white p-2 text-sm leading-relaxed text-slate-900 [&_img]:max-w-full [&_table]:w-full [&_table]:table-fixed [&_table]:border-collapse [&_td]:[overflow-wrap:anywhere] [&_th]:[overflow-wrap:anywhere] [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]">
          <h1 className="px-4 text-2xl font-semibold">{title}</h1>
          <MarkdownPreview body={body} embedContext={{ id, title, documents: embedDocuments }} />
        </article>
      </div>
      {current?.url ? <>
        <div className="flex flex-wrap gap-2 text-sm">
          <a href={current.url} download={`${title.replace(/[<>:"/\\|?*]/g, "_") || "文書"}.pdf`}
            className="rounded-md bg-violet-700 px-3 py-2 font-semibold text-white">PDF を保存</a>
          <a href={current.url} target="_blank" rel="noopener" className="rounded-md border border-slate-300 px-3 py-2 text-slate-700">別のタブで開く</a>
        </div>
        <iframe title="PDF 文書プレビュー" src={current.url}
          className="block h-[54dvh] min-h-36 w-full rounded border border-slate-200 bg-white" />
      </> : current?.error ? <div role="alert" className="text-sm text-rose-700">
        {current.error} <button type="button" onClick={() => { setResult(undefined); setAttempt(attempt + 1); }} className="underline">再試行</button>
      </div> : <p role="status" className="text-sm text-slate-600">PDF を作成中…</p>}
    </div>
  );
}
