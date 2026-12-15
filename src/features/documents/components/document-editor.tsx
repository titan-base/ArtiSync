import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { DocumentContent } from "@/server/domain/documents/documents";
import type { EmbedCandidate } from "../markdown/markdown-embedded-content";
import { MarkdownLiveEditor } from "./markdown-live-editor";

export function DocumentEditor({ id, content, renameRequest, onRenameConsumed, anchor, onAnchorConsumed, replacement, headingJump, onHeadingJumpConsumed, embedDocuments, onOpenWiki, onChange }: {
  id: string;
  content: DocumentContent;
  renameRequest?: number;
  onRenameConsumed: (version: number) => void;
  anchor?: { name: string };
  onAnchorConsumed: (anchor: { name: string }) => void;
  replacement?: number;
  headingJump?: { position: number };
  onHeadingJumpConsumed: (jump: { position: number }) => void;
  embedDocuments: readonly EmbedCandidate[];
  onOpenWiki: (target: string) => boolean;
  onChange: (content: DocumentContent) => void;
}) {
  const [localTitle, setLocalTitle] = useState(content.title);
  const displayTitle = localTitle.trim() === content.title.trim() ? localTitle : content.title;
  const title = useRef<HTMLInputElement>(null);

  const consumeRename = useEffectEvent(onRenameConsumed);

  useEffect(() => {
    if (renameRequest === undefined) return;
    title.current?.focus();
    title.current?.select();
    consumeRename(renameRequest);
  }, [renameRequest]);

  return (
    <article className="mx-auto min-w-0 w-full max-w-5xl px-5 py-6 sm:px-8 sm:py-8">
      <input ref={title} aria-label="文書タイトル" maxLength={120} value={displayTitle}
        onChange={(event) => {
          const next = event.target.value;
          setLocalTitle(next);
          const trimmed = next.trim();
          if (trimmed !== content.title.trim()) onChange({ ...content, title: trimmed });
        }}
        onBlur={() => setLocalTitle(content.title)}
        className="mb-5 w-full rounded-md border border-transparent bg-white px-2 py-1 text-2xl font-semibold tracking-tight text-slate-950 hover:border-slate-200 focus:border-violet-300 focus:outline-none sm:text-3xl" />
      <MarkdownLiveEditor id={id} title={content.title} body={content.body} initialAnchor={anchor} embedDocuments={embedDocuments}
        onAnchorConsumed={onAnchorConsumed} replacement={replacement}
        headingJump={headingJump} onHeadingJumpConsumed={onHeadingJumpConsumed} onOpenWiki={onOpenWiki} onChange={(body) => onChange({ ...content, body })} />
    </article>
  );
}
