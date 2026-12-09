import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { MathPreview, MermaidPreview } from "./markdown-renderers";
import { MarkdownProperties } from "./markdown-properties";
import { markdownFrontMatter, resolveEmbed, type EmbeddedDocument } from "../markdown/markdown-embedded-content";
import { markdownTableBreaks } from "../markdown/table/markdown-table-breaks";
import { previewWikiEmbedPrefix, withPreviewWikiLinks, withoutMarkdownComments } from "../markdown/obsidian-markdown";
import type { Root, RootContent } from "hast";

export type PreviewChanges = { kind: "added" | "removed"; lines: ReadonlySet<number>; properties: boolean };

const diffBlocks = new Set(["p", "li", "pre", "table", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "hr"]);

function markPreviewChanges(changes?: PreviewChanges) {
  return (tree: Root) => {
    if (!changes) return;
    const { lines, kind } = changes;
    function mark(node: RootContent): boolean {
      if (node.type !== "element") return false;
      const position = node.position;
      if (!position) return node.children.map(mark).some(Boolean);
      const { start, end } = position;
      let changed = false;
      const lastLine = end.column === 1 && end.line > start.line ? end.line - 1 : end.line;
      for (let line = start.line; line <= lastLine; line++) {
        if (lines.has(line)) { changed = true; break; }
      }
      if (!changed) return false;
      const childMarked = node.tagName !== "pre" && node.children.map(mark).some(Boolean);
      if (!childMarked && diffBlocks.has(node.tagName)) {
        node.properties.dataMarkdownChange = kind;
        return true;
      }
      return childMarked;
    }
    tree.children.forEach(mark);
  };
}

export function splitMarkdownPreview(body: string) {
  const properties = markdownFrontMatter(body);
  const markdown = withoutMarkdownComments(properties ? body.slice(properties[0].length).trimStart() : body);
  return { properties: properties?.[1], markdown };
}

const wikiPrefix = "artisync-wiki:";
const calloutMarker = /^\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/;

function dropCalloutMarker(children: ReactNode, markerLength: number) {
  const blocks = Children.toArray(children);
  const index = blocks.findIndex((child) => isValidElement(child) && child.type === "p");
  const paragraph = blocks[index];
  if (!isValidElement<{ children?: ReactNode }>(paragraph)) return children;
  const content = Children.toArray(paragraph.props.children);
  if (typeof content[0] !== "string") return children;
  content[0] = content[0].slice(markerLength);
  blocks[index] = cloneElement(paragraph, undefined, content);
  return blocks;
}

export function MarkdownPreview({ body, changes, onOpenWiki, embedContext }: {
  body: string;
  changes?: PreviewChanges;
  onOpenWiki?: (target: string) => boolean;
  embedContext?: { id: string; title: string; documents: readonly EmbeddedDocument[] };
}) {
  const { properties, markdown } = splitMarkdownPreview(body);
  const color = changes?.kind === "added"
    ? "[&_[data-markdown-change]]:bg-emerald-100!" : "[&_[data-markdown-change]]:bg-rose-100!";
  return (
    <div className={`min-w-0 break-words px-4 py-5 leading-relaxed [&_a]:text-violet-700 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_h1]:text-2xl [&_h2]:text-xl [&_h3]:text-lg [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-3 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-slate-50 [&_pre]:p-3 [&_td]:border [&_td]:border-slate-300 [&_td]:px-2 [&_th]:border [&_th]:border-slate-300 [&_th]:px-2 [&_ul]:list-disc ${changes ? color : ""}`}>
      {properties !== undefined && <div data-markdown-change={changes?.properties ? changes.kind : undefined}>
        <MarkdownProperties source={properties} />
      </div>}
      {markdown ? (
        <Markdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={changes ? [markdownTableBreaks, [markPreviewChanges, changes]] : [markdownTableBreaks]}
          components={{
            p: ({ children, node, ...props }) => {
              const link = node?.children.length === 1 ? node.children[0] : undefined;
              const href = link?.type === "element" && link.tagName === "a" ? link.properties.href : undefined;
              if (!embedContext || typeof href !== "string" || !href.startsWith(previewWikiEmbedPrefix)) {
                return <p {...props}>{children}</p>;
              }
              let target: string;
              try { target = decodeURIComponent(href.slice(previewWikiEmbedPrefix.length)); } catch {
                return <p {...props}>{children}</p>;
              }
              const embedded = resolveEmbed(target, { id: embedContext.id, title: embedContext.title, body }, embedContext.documents);
              return embedded ? <figure className="border-l-2 border-violet-200 pl-2">
                <figcaption className="px-4 text-xs font-medium text-violet-700">{embedded.title}</figcaption>
                <MarkdownPreview body={embedded.body} />
              </figure> : <p role="status" className="text-sm text-slate-600">埋め込み先が見つかりませんでした。 {target}</p>;
            },
            a: ({ href, children }) => {
              if (href?.startsWith(previewWikiEmbedPrefix)) return <span>{children}</span>;
              if (!href?.startsWith(wikiPrefix)) return <a href={href}>{children}</a>;
              return onOpenWiki
                ? <button type="button" className="text-violet-700 underline"
                    onClick={() => onOpenWiki(decodeURIComponent(href.slice(wikiPrefix.length)))}>{children}</button>
                : <span className="text-violet-700">{children}</span>;
            },
            blockquote: ({ children, node, ...props }) => {
              const paragraph = node?.children.find((child) => child.type === "element" && child.tagName === "p");
              const first = paragraph?.type === "element" ? paragraph.children[0] : undefined;
              const match = first?.type === "text" ? calloutMarker.exec(first.value) : null;
              if (!match) return <blockquote {...props}>{children}</blockquote>;
              const [, type, fold, title] = match;
              const heading = title.trim() || type.toUpperCase();
              const body = dropCalloutMarker(children, match[0].length);
              const headingChange = node?.position && changes?.lines.has(node.position.start.line) ? changes.kind : undefined;
              const className = "my-3 rounded-md border-l-4 border-violet-400 bg-violet-50 px-3 py-2";
              return fold ? <details className={className} open={fold === "+"}>
                <summary data-markdown-change={headingChange} className="cursor-pointer font-semibold text-violet-800">{heading}</summary>{body}
              </details> : <aside className={className}>
                <strong data-markdown-change={headingChange} className="text-violet-800">{heading}</strong>{body}
              </aside>;
            },
            img: ({ alt }) => <span>{alt || "画像"}</span>,
            table: ({ children, node }) => <div className="overflow-x-auto" data-markdown-change={node?.properties.dataMarkdownChange}><table>{children}</table></div>,
            code: ({ children, className }) => className?.split(" ").includes("math-inline")
              ? <MathPreview source={String(children)} /> : <code className={className}>{children}</code>,
            pre: ({ children, node, ...props }) => {
              const marker = node?.properties.dataMarkdownChange;
              if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
                const language = children.props.className?.split(" ");
                const source = String(children.props.children ?? "").trimEnd();
                if (language?.includes("language-mermaid")) return <div data-markdown-change={marker}><MermaidPreview source={source} /></div>;
                if (language?.includes("math-display")) return <div data-markdown-change={marker}><MathPreview source={source} block /></div>;
              }
              return <pre {...props}>{children}</pre>;
            },
          }}
          urlTransform={(url) => {
            if (/^artisync-(?:wiki|embed):(?:[A-Za-z0-9_.!~*'()-]|%[0-9a-f]{2})+$/i.test(url)) {
              try { decodeURIComponent(url.slice(url.indexOf(":") + 1)); return url; } catch { return ""; }
            }
            if (/^https?:\/\//i.test(url)) return url;
            if (!/^[\s/\\]*[/\\][/\\]|[\s\\]|^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
            return "";
          }}
        >{withPreviewWikiLinks(markdown, Boolean(embedContext))}</Markdown>
      ) : <p className="text-sm text-slate-500">本文がありません。</p>}
    </div>
  );
}
