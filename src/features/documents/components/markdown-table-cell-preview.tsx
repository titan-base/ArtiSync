import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { liveLinkHint } from "../markdown/markdown-decorations";
import { sanitizeMarkdownUrl } from "../markdown/markdown-url";
import { markdownLinkToWikiTarget, previewWikiEmbedPrefix, withoutMarkdownComments, withPreviewWikiLinks } from "../markdown/obsidian-markdown";
import { markdownTableBreaks } from "../markdown/table/markdown-table-breaks";

export function MarkdownTableCellPreview({ text }: { text: string }) {
  if (!text) return "\u00a0";
  return (
    <Markdown
      urlTransform={sanitizeMarkdownUrl}
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[markdownTableBreaks]}
      components={{
        table: ({ children }) => children,
        thead: ({ children }) => children,
        tr: ({ children }) => children,
        th: ({ children }) => children,
        a: ({ href, children }) => {
          if (!href || href.startsWith(previewWikiEmbedPrefix)) return <span>{children}</span>;
          if (/^https?:\/\//i.test(href)) {
            return <span className="cursor-pointer text-violet-700 underline" data-external-href={href} title={liveLinkHint}>{children}</span>;
          }
          let target: string | undefined;
          if (href.startsWith("artisync-wiki:")) {
            try {
              target = decodeURIComponent(href.slice("artisync-wiki:".length));
            } catch {
              return <span>{children}</span>;
            }
          } else {
            target = markdownLinkToWikiTarget(href);
          }
          return target
            ? <span className="cursor-pointer text-violet-700 underline" data-wiki-target={target} title={liveLinkHint}>{children}</span>
            : <span>{children}</span>;
        },
        img: ({ alt }) => <span>{alt || "画像"}</span>,
      }}
    >
      {withPreviewWikiLinks(withoutMarkdownComments(`| ${text} |\n| --- |`))}
    </Markdown>
  );
}
