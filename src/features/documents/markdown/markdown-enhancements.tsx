import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { MarkdownPreview } from "../components/markdown-preview";
import { MarkdownProperties } from "../components/markdown-properties";
import { MathPreview, MermaidPreview } from "../components/markdown-renderers";
import { embeddedWikiTarget, markdownFrontMatter } from "./markdown-embedded-content";
import { splitWikiLabel } from "./markdown-extensions";

export type EmbedContent = { title: string; body: string };
type EmbedResolver = (target: string, source: string) => EmbedContent | undefined;
type OpenWiki = (target: string, view: EditorView) => boolean;
type Enhancement = {
  kind: "properties" | "math" | "diagram" | "embed" | "callout";
  from: number;
  to: number;
  source: string;
  raw: string;
  block: boolean;
  embed?: EmbedContent;
  label?: string;
  folded?: boolean;
};

const roots = new WeakMap<HTMLElement, Root>();
const latestItems = new WeakMap<HTMLElement, Enhancement>();
const focusedEffect = StateEffect.define<boolean>();
export const refreshMarkdownEmbeds = StateEffect.define<null>();

class PreviewWidget extends WidgetType {
  constructor(readonly item: Enhancement, readonly openWiki: OpenWiki) { super(); }

  eq(other: PreviewWidget) {
    const a = this.item;
    const b = other.item;
    return a.kind === b.kind && a.block === b.block && a.raw === b.raw &&
      a.embed?.title === b.embed?.title && a.embed?.body === b.embed?.body;
  }

  updateDOM(element: HTMLElement, view: EditorView, previous: this) {
    if (this.item.kind === "properties" && previous.item.kind === "properties") {
      const root = roots.get(element);
      if (!root) return false;
      latestItems.set(element, this.item);
      this.render(element, view, root);
      return true;
    }
    if (!this.eq(previous)) return false;
    latestItems.set(element, this.item);
    return true;
  }

  toDOM(view: EditorView) {
    const item = this.item;
    const element = view.dom.ownerDocument.createElement(item.block ? "div" : "span");
    if (item.block) element.className = "mx-2 rounded-md border border-slate-200 bg-white p-3";
    const root = createRoot(element);
    roots.set(element, root);
    latestItems.set(element, item);
    this.render(element, view, root);
    return element;
  }

  private render(element: HTMLElement, view: EditorView, root: Root) {
    const item = this.item;
    const onOpenWiki = (target: string) => this.openWiki(target, view);
    const embedded = item.embed;

    function currentRange() {
      if (!view.contentDOM.contains(element)) return;
      const current = latestItems.get(element) ?? item;
      const from = view.posAtDOM(element);
      const to = from + current.raw.length;
      if (view.state.sliceDoc(from, to) === current.raw) return { from, to };
    }

    function reveal() {
      const range = currentRange();
      if (!range) return;
      view.dispatch({ selection: { anchor: range.from }, scrollIntoView: true });
      view.focus();
    }

    if (item.kind === "math" && !item.block) {
      root.render(<button type="button" title="数式を編集" onClick={reveal}><MathPreview source={item.source} /></button>);
      return;
    }

    function updateProperties(source: string) {
      const range = currentRange();
      if (!range) return;
      view.dispatch({ changes: {
        ...range, insert: source ? `---\n${source}\n---` : "---\n---",
      }, userEvent: "input.properties" });
    }

    root.render(
      <>
        <div className="mb-2 flex justify-end">
          <button type="button" onClick={reveal} className="rounded px-2 text-xs text-violet-700 hover:bg-violet-50">原文を編集</button>
        </div>
        {item.kind === "properties" && <MarkdownProperties source={item.source} onChange={updateProperties} />}
        {item.kind === "math" && <MathPreview source={item.source} block />}
        {item.kind === "diagram" && <MermaidPreview source={item.source} />}
        {item.kind === "callout" && (item.folded === undefined ? (
          <aside className="rounded-md border-l-4 border-violet-400 bg-violet-50 p-3">
            <strong className="text-sm text-violet-800">{item.label}</strong>
            {item.source.trim() && <MarkdownPreview body={item.source} onOpenWiki={onOpenWiki} />}
          </aside>
        ) : (
          <details open={!item.folded} className="rounded-md border-l-4 border-violet-400 bg-violet-50 p-3">
            <summary className="cursor-pointer text-sm font-semibold text-violet-800">{item.label}</summary>
            {item.source.trim() && <MarkdownPreview body={item.source} onOpenWiki={onOpenWiki} />}
          </details>
        ))}
        {item.kind === "embed" && (embedded ? (
          <figure className="border-l-2 border-violet-200 pl-2">
            <figcaption className="px-4 text-xs font-medium text-violet-700">{embedded.title}</figcaption>
            <MarkdownPreview body={embedded.body} onOpenWiki={(target) => onOpenWiki(embeddedWikiTarget(embedded.title, target))} />
          </figure>
        ) : <p role="status" className="text-sm text-slate-600">埋め込み先が見つかりませんでした。 {item.source}</p>)}
      </>,
    );
  }

  destroy(element: HTMLElement) {
    const root = roots.get(element);
    if (!root) return;
    roots.delete(element);
    queueMicrotask(() => root.unmount());
  }
}

function readEnhancements(state: EditorState, resolveEmbed: EmbedResolver) {
  const body = state.doc.toString();
  const ranges: Enhancement[] = [];
  const code: Array<{ from: number; to: number; fenced: boolean }> = [];
  function add(kind: Enhancement["kind"], from: number, to: number, source: string, block: boolean, embed?: EmbedContent) {
    if (from < to) ranges.push({ kind, from, to, source, raw: body.slice(from, to), block, embed });
  }
  const metadata = markdownFrontMatter(body);
  if (metadata) add("properties", 0, metadata[0].length, metadata[1], true);
  syntaxTree(state).iterate({
    enter({ name, from, to, node }) {
      if (name === "FencedCode" || name === "CodeBlock") {
        code.push({ from, to, fenced: name === "FencedCode" });
        if (name === "FencedCode" && node.parent?.name === "Document") {
          const info = node.getChild("CodeInfo");
          const content = node.getChild("CodeText");
          if (info && body.slice(info.from, info.to).trim().toLowerCase() === "mermaid") {
            add("diagram", from, to, content ? body.slice(content.from, content.to) : "", true);
          }
        }
        return false;
      }
      if (name === "InlineMath" && /^\$[^$]/.test(body.slice(from, to))) add("math", from, to, body.slice(from + 1, to - 1), false);
      if (name === "Blockquote" && node.parent?.name === "Document") {
        const raw = body.slice(from, to);
        const match = /^>\s?\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/.exec(raw);
        if (match) {
          ranges.push({
            kind: "callout", from, to, raw, block: true,
            label: match[3].trim() || match[1].toUpperCase(),
            folded: match[2] ? match[2] === "-" : undefined,
            source: raw.slice(match[0].length).split("\n").map((line) => line.replace(/^> ?/, "")).join("\n"),
          });
          return false;
        }
      }
      if (name === "WikiEmbed" && node.parent?.name === "Paragraph" && node.parent.parent?.name === "Document") {
        const line = state.doc.lineAt(from);
        if (line.text.trim() !== body.slice(from, to)) return;
        const { target } = splitWikiLabel(body.slice(from + 3, to - 2));
        add("embed", line.from, line.to, target, true, resolveEmbed(target, body));
      }
    },
  });
  const start = metadata?.[0].length ?? 0;
  let codeIndex = 0;
  let opener: { from: number; content: number } | undefined;
  for (const match of body.slice(start).matchAll(/^ {0,3}\$\$[ \t]*(?:([^$\n]+)\$\$[ \t]*)?$/gm)) {
    const from = start + match.index;
    const end = from + match[0].length;
    while (codeIndex < code.length && code[codeIndex].to <= from) {
      if (code[codeIndex].fenced) opener = undefined;
      codeIndex++;
    }
    const containing = code[codeIndex];
    if (containing && containing.from <= from) continue;
    if (opener && !match[1]) {
      add("math", opener.from, end, body.slice(opener.content, from).trim(), true);
      opener = undefined;
    } else {
      if (match[1]) add("math", from, end, match[1].trim(), true);
      else opener = { from, content: end };
    }
  }

  const blocks: Enhancement[] = [];
  for (const item of ranges.filter((range) => range.block).sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (item.from >= (blocks.at(-1)?.to ?? 0)) blocks.push(item);
  }
  let blockIndex = 0;
  const inline = ranges.filter((item) => !item.block).filter((item) => {
    while (blocks[blockIndex]?.to <= item.from) blockIndex++;
    return !blocks[blockIndex] || blocks[blockIndex].from >= item.to;
  });
  return [...blocks, ...inline];
}

function buildPreviews(state: EditorState, focused: boolean, items: Enhancement[], openWiki: OpenWiki) {
  return Decoration.set(items.filter((item) => !focused ||
    !state.selection.ranges.some((range) => range.from <= item.to && range.to >= item.from))
    .map((item) => Decoration.replace({ widget: new PreviewWidget(item, openWiki), block: item.block }).range(item.from, item.to)), true);
}

export function markdownEnhancements(resolveEmbed: EmbedResolver, openWiki: OpenWiki) {
  const field = StateField.define({
    create(state) {
      const items = readEnhancements(state, resolveEmbed);
      return { focused: false, items, decorations: buildPreviews(state, false, items, openWiki) };
    },
    update(previous, transaction) {
      const focus = transaction.effects.find((effect) => effect.is(focusedEffect));
      const refresh = transaction.effects.some((effect) => effect.is(refreshMarkdownEmbeds));
      const needsParse = refresh || transaction.docChanged || syntaxTree(transaction.startState) !== syntaxTree(transaction.state);
      if (!focus && !transaction.selection && !needsParse) return previous;
      const focused = focus?.value ?? previous.focused;
      const items = needsParse ? readEnhancements(transaction.state, resolveEmbed) : previous.items;
      return { focused, items, decorations: buildPreviews(transaction.state, focused, items, openWiki) };
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
  });
  return [field, EditorView.focusChangeEffect.of((_state, focused) => focusedEffect.of(focused))];
}
