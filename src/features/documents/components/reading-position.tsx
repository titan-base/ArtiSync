import { useEffect, useEffectEvent, useRef } from "react";
import { findMarkdownAnchor, headingLabel } from "../markdown/markdown-embedded-content";

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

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
      const label = withoutSpaces(headingLabel(body.slice(position).split("\n", 1)[0]));
      const headings = marker.current?.parentElement?.querySelectorAll("article :is(h1, h2, h3, h4, h5, h6)") ?? [];
      // 先頭の見出しは文書のタイトル。
      [...headings].slice(1).find((heading) => withoutSpaces(heading.textContent ?? "") === label)?.scrollIntoView();
    }
    if (headingJump) onHeadingJumpConsumed(headingJump);
    if (anchor) onAnchorConsumed(anchor);
  });
  useEffect(() => {
    if (headingJump || anchor) jump();
  }, [headingJump, anchor]);
  return <span ref={marker} hidden />;
}
