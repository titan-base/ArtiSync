import type { Root } from "hast";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { liveLinkHint } from "../markdown/markdown-decorations";
import { sanitizeMarkdownUrl } from "../markdown/markdown-url";
import { markdownLinkToWikiTarget, markdownLinkUrl, normalizeLinkLabel, previewWikiEmbedPrefix, withoutMarkdownComments, withPreviewWikiLinks } from "../markdown/markdown-extensions";
import { markdownTableBreaks } from "../markdown/table/markdown-table-breaks";

function onlyTables() {
  return (tree: Root) => {
    tree.children = tree.children.filter((node) => node.type === "element" && node.tagName === "table");
  };
}

export function MarkdownTableCellPreview({ text, references }: {
  text: string;
  references?: ReadonlyMap<string, string>;
}) {
  if (!text) return "\u00a0";
  // Only pass definitions used by this cell to the GFM parser.
  const definitions = new Set<string>();
  if (references?.size) {
    for (const [label, name] of text.matchAll(/\[((?:\\.|[^\[\]\\])+)\]/g)) {
      if (name.length > 999 || /[\r\n]/.test(name)) continue;
      const url = references.get(normalizeLinkLabel(name));
      if (!url) continue;
      const safeUrl = sanitizeMarkdownUrl(markdownLinkUrl(url));
      if (!safeUrl || /[<>]/.test(safeUrl)) continue;
      definitions.add(`${label}: <${safeUrl}>`);
    }
  }
  return (
    <Markdown
      urlTransform={sanitizeMarkdownUrl}
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[onlyTables, markdownTableBreaks]}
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
      {withPreviewWikiLinks(withoutMarkdownComments(`| ${text} |\n| --- |`)) + (definitions.size ? "\n\n" + [...definitions].join("\n\n") : "")}
    </Markdown>
  );
}
