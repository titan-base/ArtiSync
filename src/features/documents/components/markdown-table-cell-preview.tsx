import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { markdownTableBreaks } from "../markdown/table/markdown-table-breaks";

export function MarkdownTableCellPreview({ text }: { text: string }) {
  if (!text) return "\u00a0";
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[markdownTableBreaks]}
      components={{
        table: ({ children }) => children,
        thead: ({ children }) => children,
        tr: ({ children }) => children,
        th: ({ children }) => children,
        a: ({ children }) => <span className="text-violet-700 underline">{children}</span>,
        img: ({ alt }) => <span>{alt || "画像"}</span>,
      }}
    >{`| ${text} |\n| --- |`}</Markdown>
  );
}
