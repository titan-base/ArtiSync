import { useEffect, useEffectEvent, useRef } from "react";
import { findMarkdownAnchor } from "../markdown/markdown-embedded-content";
import { previewLineAt } from "./markdown-preview";

// 見るだけの画面にはエディターがないため、目次や見出しリンクの移動先をプレビューの中から探す。
export function ReadingPosition({ body, headingJump, onHeadingJumpConsumed, anchor, onAnchorConsumed }: {
  body: string;
  headingJump?: { position: number };
  onHeadingJumpConsumed: (jump: { position: number }) => void;
  anchor?: { name: string };
  onAnchorConsumed: (anchor: { name: string }) => void;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const jump = useEffectEvent(() => {
    const position = headingJump?.position ?? (anchor && findMarkdownAnchor(body, anchor.name)?.from);
    if (position !== undefined) {
      const line = previewLineAt(body, position);
      const blocks = marker.current?.parentElement?.querySelectorAll<HTMLElement>("article [data-source-line]") ?? [];
      // 埋め込みの前には空行が足されるので、行が一致しなければ次のブロックへ移る。
      [...blocks].find((block) => Number(block.dataset.sourceLine) >= line)?.scrollIntoView();
    }
    if (headingJump) onHeadingJumpConsumed(headingJump);
    if (anchor) onAnchorConsumed(anchor);
  });
  useEffect(() => {
    if (headingJump || anchor) jump();
  }, [headingJump, anchor]);
  return <span ref={marker} hidden />;
}
