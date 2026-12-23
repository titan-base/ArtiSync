import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { isValidElement, type ReactNode } from "react";
import { MathPreview, MermaidPreview } from "./markdown-renderers";
import { MarkdownProperties } from "./markdown-properties";
import { embeddedWikiTarget, markdownFrontMatter, resolveEmbed, type EmbedCandidate } from "../markdown/markdown-embedded-content";
import { markdownTableBreaks } from "../markdown/table/markdown-table-breaks";
import { markdownLinkToWikiTarget, previewWikiEmbedPrefix, withPreviewWikiLinks, withoutMarkdownComments } from "../markdown/markdown-extensions";
import type { Root, RootContent } from "hast";
import { sanitizeMarkdownUrl } from "../markdown/markdown-url";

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
  const markdown = withoutMarkdownComments(properties ? body.slice(properties[0].length).replace(/^(?:\r?\n)+/, "") : body);
  return { properties: properties?.[1], markdown };
}

// 元の本文の位置が、プレビューに渡す Markdown の何行目になるかを返す。position はブロックの先頭を指す。
// プレビュー用の書き換えはブロックの中で閉じているので、手前だけを書き換えて行を数えればよい。
export function previewLineAt(body: string, position: number) {
  return withPreviewWikiLinks(splitMarkdownPreview(body.slice(0, position)).markdown, true).split(/\r\n|\n|\r/).length;
}

// 目次やリンクの移動先になるブロックと見出しに、Markdown の行番号を持たせる。
// unified はオプションの true を undefined に変えるので、オブジェクトで受け取る。
function markSourceLines({ enabled }: { enabled?: boolean }) {
  return (tree: Root) => {
    if (!enabled) return;
    function visit(node: RootContent, topLevel: boolean) {
      if (node.type !== "element") return;
      if (node.position && (topLevel || /^h[1-6]$/.test(node.tagName))) node.properties.dataSourceLine = node.position.start.line;
      node.children.forEach((child) => visit(child, false));
    }
    tree.children.forEach((node) => visit(node, true));
  };
}

const wikiPrefix = "artisync-wiki:";
const calloutMarker = /^\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/;

function renderCallouts() {
  return (tree: Root) => {
    function visit(node: RootContent) {
      if (node.type !== "element") return;
      if (node.tagName === "blockquote") {
        const index = node.children.findIndex((child) => child.type === "element");
        const paragraph = node.children[index];
        if (paragraph?.type === "element" && paragraph.tagName === "p") {
          const first = paragraph.children[0];
          const match = first?.type === "text" ? calloutMarker.exec(first.value) : null;
          if (match && first.type === "text") {
            const [, type, fold, title] = match;
            node.properties.dataCalloutHeading = title.trim() || type.toUpperCase();
            node.properties.dataCalloutFold = fold;
            first.value = first.value.slice(match[0].length);
            if (!first.value) {
              paragraph.children.shift();
              const afterHeading = paragraph.children[0];
              if (afterHeading?.type === "element" && afterHeading.tagName === "br") {
                paragraph.children.shift();
                const afterBreak = paragraph.children[0];
                if (afterBreak?.type === "text") {
                  afterBreak.value = afterBreak.value.trimStart();
                  if (!afterBreak.value) paragraph.children.shift();
                }
              }
            }
            if (!paragraph.children.length) node.children.splice(index, 1);
          }
        }
      }
      node.children.forEach(visit);
    }
    tree.children.forEach(visit);
  };
}

export function MarkdownPreview({ body, changes, sourceLines, onOpenWiki, embedContext }: {
  body: string;
  changes?: PreviewChanges;
  sourceLines?: boolean;
  onOpenWiki?: (target: string) => boolean;
  embedContext?: { id: string; title: string; documents: readonly EmbedCandidate[] };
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
          rehypePlugins={[[markSourceLines, { enabled: sourceLines }], markdownTableBreaks, renderCallouts, [markPreviewChanges, changes]]}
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
              return embedded ? <figure data-source-line={node?.properties.dataSourceLine} className="border-l-2 border-violet-200 pl-2">
                <figcaption className="px-4 text-xs font-medium text-violet-700">{embedded.title}</figcaption>
                <MarkdownPreview body={embedded.body} onOpenWiki={onOpenWiki &&
                  ((target) => onOpenWiki(embeddedWikiTarget(embedded.title, target)))} />
              </figure> : <p data-source-line={node?.properties.dataSourceLine} role="status" className="text-sm text-slate-600">埋め込み先が見つかりませんでした。 {target}</p>;
            },
            a: ({ href, children }) => {
              if (!href || href.startsWith(previewWikiEmbedPrefix)) return <span>{children}</span>;
              if (/^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
              const wiki = href.startsWith(wikiPrefix);
              const target = wiki ? decodeURIComponent(href.slice(wikiPrefix.length)) : markdownLinkToWikiTarget(href);
              if (target && onOpenWiki) return <button type="button" className="text-violet-700 underline"
                onClick={() => onOpenWiki(target)}>{children}</button>;
              return wiki || target ? <span className="text-violet-700">{children}</span> : <a href={href}>{children}</a>;
            },
            blockquote: ({ children, node, ...props }) => {
              const heading = node?.properties.dataCalloutHeading;
              if (typeof heading !== "string") return <blockquote {...props}>{children}</blockquote>;
              const fold = node?.properties.dataCalloutFold;
              const headingChange = node?.position && changes?.lines.has(node.position.start.line) ? changes.kind : undefined;
              const line = node?.properties.dataSourceLine;
              const className = "my-3 rounded-md border-l-4 border-violet-400 bg-violet-50 px-3 py-2";
              return fold ? <details data-source-line={line} className={className} open={fold === "+"}>
                <summary data-markdown-change={headingChange} className="cursor-pointer font-semibold text-violet-800">{heading}</summary>{children}
              </details> : <aside data-source-line={line} className={className}>
                <strong data-markdown-change={headingChange} className="text-violet-800">{heading}</strong>{children}
              </aside>;
            },
            img: ({ alt }) => <span>{alt || "画像"}</span>,
            table: ({ children, node }) => <div className="overflow-x-auto" data-source-line={node?.properties.dataSourceLine} data-markdown-change={node?.properties.dataMarkdownChange}><table>{children}</table></div>,
            code: ({ children, className }) => className?.split(" ").includes("math-inline")
              ? <MathPreview source={String(children)} /> : <code className={className}>{children}</code>,
            pre: ({ children, node, ...props }) => {
              const marker = node?.properties.dataMarkdownChange;
              const line = node?.properties.dataSourceLine;
              if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
                const language = children.props.className?.split(" ");
                const source = String(children.props.children ?? "").trimEnd();
                if (language?.includes("language-mermaid")) return <div data-source-line={line} data-markdown-change={marker}><MermaidPreview source={source} /></div>;
                if (language?.includes("math-display")) return <div data-source-line={line} data-markdown-change={marker}><MathPreview source={source} block /></div>;
              }
              return <pre {...props}>{children}</pre>;
            },
          }}
          urlTransform={sanitizeMarkdownUrl}
        >{withPreviewWikiLinks(markdown, Boolean(embedContext))}</Markdown>
      ) : <p className="text-sm text-slate-500">本文がありません。</p>}
    </div>
  );
}
