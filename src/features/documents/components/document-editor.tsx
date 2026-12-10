import { useEffect, useRef } from "react";
import type { DocumentContent } from "@/server/domain/documents/documents";
import type { EmbeddedDocument } from "../markdown/markdown-embedded-content";
import { MarkdownLiveEditor } from "./markdown-live-editor";

export function DocumentEditor({ id, content, renameRequest, anchor, onAnchorConsumed, replacement, headingJump, embedDocuments, onOpenWiki, onChange }: {
  id: string;
  content: DocumentContent;
  renameRequest?: number;
  anchor?: { name: string };
  onAnchorConsumed: (anchor: { name: string }) => void;
  replacement?: number;
  headingJump?: { position: number };
  embedDocuments: readonly EmbeddedDocument[];
  onOpenWiki: (target: string) => boolean;
  onChange: (content: DocumentContent) => void;
}) {
  const title = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renameRequest === undefined) return;
    title.current?.focus();
    title.current?.select();
  }, [renameRequest]);

  return (
    <article className="mx-auto min-w-0 w-full max-w-5xl px-5 py-6 sm:px-8 sm:py-8">
      <input ref={title} aria-label="文書タイトル" maxLength={120} value={content.title}
        onChange={(event) => onChange({ ...content, title: event.target.value })}
        className="mb-5 w-full rounded-md border border-transparent bg-white px-2 py-1 text-2xl font-semibold tracking-tight text-slate-950 hover:border-slate-200 focus:border-violet-300 focus:outline-none sm:text-3xl" />
      <MarkdownLiveEditor id={id} title={content.title} body={content.body} initialAnchor={anchor} embedDocuments={embedDocuments}
        onAnchorConsumed={onAnchorConsumed} replacement={replacement}
        headingJump={headingJump} onOpenWiki={onOpenWiki} onChange={(body) => onChange({ ...content, body })} />
    </article>
  );
}
