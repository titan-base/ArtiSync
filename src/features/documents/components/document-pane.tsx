import type { ReactNode } from "react";
import type { DocumentContent, DocumentEntry } from "@/server/domain/documents/documents";
import type { EmbedCandidate } from "../markdown/markdown-embedded-content";
import { DocumentActions } from "./document-actions";
import { DocumentEditor } from "./document-editor";
import { ReadingPosition } from "./reading-position";
import { MarkdownPreview } from "./markdown-preview";

export function DocumentSyncError({ error, retry }: { error: string; retry: () => void }) {
  return <p role="alert" className="px-4 py-3 text-sm text-rose-700">
    {error}<button type="button" className="ml-2 underline" onClick={retry}>再試行</button>
  </p>;
}

export function DocumentPane({ readOnly, reading, onReadingChange, entry, syncError, draft, conflict, error, saving, deleting, moving, recovery, renameRequest, onRenameConsumed, anchor, onAnchorConsumed, replacement, embedDocuments, headingJump, onHeadingJumpConsumed, onRename, onOpenWiki, onChange, onResume, onAcceptRemote, onSave, onDelete, onClose }: {
  entry: DocumentEntry;
  draft?: DocumentContent;
  conflict?: DocumentEntry;
  error?: string;
  syncError?: ReactNode;
  readOnly?: boolean;
  saving: boolean;
  deleting: boolean;
  moving: boolean;
  recovery?: ReactNode;
  reading: boolean;
  onReadingChange: (reading: boolean) => void;
  renameRequest?: number;
  onRenameConsumed: (version: number) => void;
  anchor?: { name: string };
  onAnchorConsumed: (anchor: { name: string }) => void;
  replacement?: number;
  embedDocuments: readonly EmbedCandidate[];
  headingJump?: { position: number };
  onHeadingJumpConsumed: (jump: { position: number }) => void;
  onRename: () => void;
  onOpenWiki: (target: string) => boolean;
  onChange: (content: DocumentContent) => void;
  onResume: (entry: DocumentEntry) => void;
  onAcceptRemote: (entry: DocumentEntry) => void;
  onSave: () => void;
  onDelete: () => void;
  onClose?: () => void;
}) {
  const content = draft ?? entry;
  const isReading = readOnly || reading && renameRequest === undefined && headingJump === undefined && anchor === undefined;
  return (
    <section aria-label={onClose ? "右の文書" : "文書"} className="flex min-h-0 min-w-0 flex-1 flex-col bg-white">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <span title={content.title} className="mr-auto min-w-0 truncate text-sm font-semibold text-slate-800">{content.title}</span>
        <DocumentActions id={entry.id} title={content.title} dirty={Boolean(draft)} saving={saving}
          blocked={Boolean(conflict)} deleting={deleting} moving={moving} saveFailed={Boolean(draft && error)} onSave={onSave} onDelete={onDelete}
          reading={isReading} readOnly={readOnly}
          onReading={() => onReadingChange(!isReading)}
          onRename={() => { onReadingChange(false); onRename(); }} />
        {onClose && <button type="button" onClick={onClose} className="rounded-lg px-2 py-2 text-sm text-violet-700 hover:bg-violet-100">右ペインを閉じる</button>}
      </header>
      {syncError}
      <div inert={deleting || moving} className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pt-24">
        {recovery}
        {error && <p role="alert" className="px-4 py-3 text-sm text-rose-700">{error}</p>}
        {conflict && (
          <section className="m-4 space-y-2 rounded-xl border border-amber-300/60 p-4">
            <h2 role="alert" className="font-semibold text-amber-800">別の画面で更新されました</h2>
            <p className="text-sm">自動保存を停止しました。最新の保存内容と下の編集内容を見比べ、残す内容を選んでください。</p>
            <details>
              <summary>最新の保存内容を表示</summary>
              <h3 className="mt-2 font-semibold">{conflict.title}</h3>
              <MarkdownPreview body={conflict.body} onOpenWiki={onOpenWiki} />
            </details>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => {
                if (window.confirm("この画面の編集中の内容を破棄し、保存済みの最新版を開きますか？")) onAcceptRemote(conflict);
              }} className="rounded-lg border border-amber-200 px-3 py-2 text-sm">保存済みの最新版を使う</button>
              <button onClick={() => {
                if (window.confirm("保存済みの最新版のタイトルと本文を、この画面の編集内容で置き換えますか？")) onResume(conflict);
              }} className="rounded-lg border border-rose-200 px-3 py-2 text-sm text-rose-700">自分の編集で上書き</button>
            </div>
          </section>
        )}
        {isReading && <article className="mx-auto w-full max-w-5xl px-5 py-6 sm:px-8">
          <h2 className="px-4 text-2xl font-semibold">{content.title}</h2>
          <MarkdownPreview body={content.body} sourceLines={readOnly} embedContext={{ id: entry.id, title: content.title, documents: embedDocuments }}
            onOpenWiki={onOpenWiki} />
        </article>}
        {readOnly && <ReadingPosition body={content.body} headingJump={headingJump} onHeadingJumpConsumed={onHeadingJumpConsumed}
          anchor={anchor} onAnchorConsumed={onAnchorConsumed} />}
        {!readOnly && <div hidden={isReading}>
          <DocumentEditor id={entry.id} content={content} renameRequest={renameRequest} anchor={anchor} embedDocuments={embedDocuments}
            onRenameConsumed={(version) => { onReadingChange(false); onRenameConsumed(version); }}
            onHeadingJumpConsumed={(jump) => { onReadingChange(false); onHeadingJumpConsumed(jump); }}
            onAnchorConsumed={(consumed) => { onReadingChange(false); onAnchorConsumed(consumed); }} replacement={replacement}
            headingJump={headingJump} onOpenWiki={onOpenWiki} onChange={onChange} />
        </div>}
      </div>
    </section>
  );
}
