import { syntaxTree } from "@codemirror/language";
import type { Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from "@codemirror/view";
import { TaskCheckbox } from "./markdown-task-checkbox";
import { markdownFrontMatter } from "./markdown-embedded-content";
import { markdownLinkResolver, markdownLinkToWikiTarget, resolveDocumentReferences, splitWikiLabel } from "./markdown-extensions";
import { sanitizeMarkdownUrl } from "./markdown-url";

export const liveLinkHint = "Ctrl / ⌘ + クリックで開く";

const lineStyles: Record<string, string> = {
  ATXHeading1: "md-heading-1", SetextHeading1: "md-heading-1",
  ATXHeading2: "md-heading-2", SetextHeading2: "md-heading-2",
  ATXHeading3: "md-heading-3", ATXHeading4: "md-heading-4", ATXHeading5: "md-heading-4", ATXHeading6: "md-heading-4",
  Blockquote: "md-quote", FencedCode: "md-code-block", CodeBlock: "md-code-block",
  TableHeader: "md-table-header", TableRow: "md-table-row",
};

const inlineStyles: Record<string, string> = {
  StrongEmphasis: "md-strong", Emphasis: "md-emphasis", Strikethrough: "md-strike",
  InlineCode: "md-inline-code", Link: "md-link", Image: "md-image",
  MarkdownHighlight: "md-highlight", WikiLink: "md-link", WikiEmbed: "md-image",
  MarkdownComment: "md-comment",
};

const hiddenMarks = new Set(["EmphasisMark", "StrikethroughMark", "CodeMark", "CodeInfo", "LinkMark", "LinkTitle", "HeaderMark", "QuoteMark", "ExtensionMark"]);
const hidden = Decoration.replace({});

function textColumns(text: string) {
  return Array.from(text).reduce((width, character) => width + (/[^\x00-\xff]/.test(character) ? 2 : 1), 0);
}

class PreviewSymbol extends WidgetType {
  constructor(readonly text: string, readonly className: string) { super(); }

  eq(other: PreviewSymbol) {
    return this.text === other.text && this.className === other.className;
  }

  ignoreEvent() {
    return false;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = this.className;
    span.setAttribute("aria-hidden", "true");
    span.textContent = this.text;
    return span;
  }
}

export function buildMarkdownDecorations(view: EditorView) {
  const { state, viewport } = view;
  const { doc } = state;
  const selections = view.hasFocus ? state.selection.ranges : [];
  const active = selections.map((range) => ({
    from: doc.lineAt(range.from).number,
    to: doc.lineAt(range.to).number,
  }));
  const visibleStart = doc.lineAt(viewport.from).number;
  const visibleEnd = doc.lineAt(viewport.to).number;
  const decorations: Range<Decoration>[] = [];
  const activeLine = (line: number) => active.some((range) => range.from <= line && range.to >= line);
  const frontMatterEnd = doc.sliceString(0, 3) === "---" ? markdownFrontMatter(doc.toString())?.[0].length ?? 0 : 0;
  if (frontMatterEnd) {
    const end = Math.min(doc.lineAt(frontMatterEnd).number, visibleEnd);
    for (let number = visibleStart; number <= end; number++) {
      decorations.push(Decoration.line({ class: "md-properties-source" }).range(doc.line(number).from));
    }
  }

  const tree = syntaxTree(state);
  let resolveLink: ReturnType<typeof markdownLinkResolver> | undefined;
  tree.iterate({
    from: viewport.from,
    to: viewport.to,
    enter({ name, from, to, node }) {
      if (name !== "Document" && from < frontMatterEnd && to <= frontMatterEnd) return false;
      const first = doc.lineAt(from);
      const style = lineStyles[name] || inlineStyles[name];
      if (name === "Table") {
        const rows = [...node.getChildren("TableHeader"), ...node.getChildren("TableRow")].map((row) => {
          const separators = row.getChildren("TableDelimiter");
          const ranges = separators.map((separator, index) => ({
            from: separators[index - 1]?.to ?? row.from,
            to: separator.from,
          }));
          ranges.push({ from: separators.at(-1)?.to ?? row.from, to: row.to });
          if (ranges[0]?.from === ranges[0]?.to) ranges.shift();
          if (ranges.at(-1)?.from === ranges.at(-1)?.to) ranges.pop();
          return { line: doc.lineAt(row.from).number, ranges };
        });
        const widths: number[] = [];
        for (const row of rows) {
          row.ranges.forEach((cell, index) => {
            widths[index] = Math.max(widths[index] ?? 0, textColumns(doc.sliceString(cell.from, cell.to)));
          });
        }
        for (const { line, ranges } of rows) {
          if (line < visibleStart || line > visibleEnd || activeLine(line)) continue;
          ranges.forEach((cell, index) => {
            if (cell.from === cell.to) {
              decorations.push(Decoration.widget({ widget: new PreviewSymbol("\u00a0".repeat(widths[index]), "md-table-cell") }).range(cell.from));
              return;
            }
            decorations.push(Decoration.mark({
              class: "md-table-cell",
              attributes: { style: `min-width:${widths[index]}ch` },
            }).range(cell.from, cell.to));
          });
        }
      }
      if (name === "Blockquote") {
        const marker = /^ {0,3}>\s?\[!([\w-]+)\]([+-]?)[ \t]*/.exec(first.text);
        if (marker) {
          const last = Math.min(doc.lineAt(Math.max(from, to - 1)).number, visibleEnd);
          for (let number = Math.max(first.number, visibleStart); number <= last; number++) {
            decorations.push(Decoration.line({ class: "md-callout" }).range(doc.line(number).from));
          }
          if (!activeLine(first.number)) {
            const start = first.from + marker[0].indexOf("[");
            decorations.push(Decoration.replace({ widget: new PreviewSymbol(marker[1].toUpperCase() + " ", "md-callout-label") })
              .range(start, first.from + marker[0].length));
          }
        }
      }
      if (style) {
        const last = doc.lineAt(Math.max(from, to - 1)).number;
        for (let number = Math.max(first.number, visibleStart); number <= Math.min(last, visibleEnd); number++) {
          const line = doc.line(number);
          if (lineStyles[name]) {
            decorations.push(Decoration.line({ class: style }).range(line.from));
          } else if (Math.max(from, line.from) < Math.min(to, line.to)) {
            let attributes: Record<string, string> | undefined;
            if (name === "WikiLink") {
              const target = splitWikiLabel(doc.sliceString(from + 2, to - 2)).target;
              if (target) attributes = { "data-wiki-target": target, title: liveLinkHint };
            } else if (name === "Link") {
              resolveLink ??= markdownLinkResolver(doc.toString(), tree, resolveDocumentReferences(doc, tree, frontMatterEnd).references);
              const safe = sanitizeMarkdownUrl(resolveLink(node) ?? "");
              if (/^https?:\/\//i.test(safe)) {
                attributes = { "data-external-href": safe, title: liveLinkHint };
              } else {
                const target = safe ? markdownLinkToWikiTarget(safe) : undefined;
                if (target) attributes = { "data-wiki-target": target, title: liveLinkHint };
              }
            }
            decorations.push(Decoration.mark({ class: style, attributes }).range(Math.max(from, line.from), Math.min(to, line.to)));
          }
        }
      }

      const parent = node.parent?.name;
      const content = doc.sliceString(from, to);
      if (name === "TaskMarker") {
        const end = Math.min(first.to, node.parent?.to ?? first.to);
        const label = doc.sliceString(to, end).trim();
        if (!activeLine(first.number)) {
          decorations.push(Decoration.replace({ widget: new TaskCheckbox(from, content, label) }).range(from, to));
        }
        if (/^\[x\]$/i.test(content) && to < end) {
          decorations.push(Decoration.mark({ class: "md-task-completed" }).range(to, end));
        }
        return;
      }
      if (name === "ListMark" && !activeLine(first.number)) {
        const marker = node.parent?.getChild("Task")?.getChild("TaskMarker");
        if (marker && doc.lineAt(marker.from).number === first.number) {
          decorations.push(hidden.range(from, marker.from));
          return;
        }
      }
      if (to > first.to) return;
      const container = node.parent;
      const inline = container && Object.hasOwn(inlineStyles, container.name);
      const showSource = inline
        ? selections.some((range) => range.from <= container.to && range.to >= container.from)
        : activeLine(first.number);
      if (showSource) return;
      if (name === "HorizontalRule" || (name === "TableDelimiter" && parent === "Table")) {
        decorations.push(Decoration.replace({ widget: new PreviewSymbol("", "md-rule") }).range(from, to));
      } else if (name === "ListMark" && /^[-+*]$/.test(content)) {
        decorations.push(Decoration.replace({ widget: new PreviewSymbol("•", "md-symbol") }).range(from, to));
      } else if (name === "TableDelimiter") {
        decorations.push(Decoration.replace({ widget: new PreviewSymbol("│", "md-table-divider") }).range(from, to));
      } else if (hiddenMarks.has(name) || (name === "URL" && (parent === "Link" || parent === "Image"))) {
        const end = name === "HeaderMark" || name === "QuoteMark"
          ? to + (doc.sliceString(to, Math.min(to + 1, first.to)) === " " ? 1 : 0) : to;
        if (from < end) decorations.push(hidden.range(from, end));
      }
    },
  });
  return Decoration.set(decorations, true);
}

export const markdownDecorations = ViewPlugin.fromClass(class {
  decorations;

  constructor(view: EditorView) {
    this.decorations = buildMarkdownDecorations(view);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.focusChanged || update.viewportChanged ||
      syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = buildMarkdownDecorations(update.view);
    }
  }
}, {
  decorations: (plugin) => plugin.decorations,
  provide: (plugin) => EditorView.atomicRanges.of((view) =>
    (view.plugin(plugin)?.decorations ?? Decoration.none).update({
      filter: (from, to, decoration) => decoration.point && from < to,
    })),
});

export const markdownEditorTheme = EditorView.theme({
  "&": { minHeight: "55vh", fontSize: "1rem", color: "#1e293b" },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { minHeight: "55vh", padding: "0 0 45dvh", fontFamily: "inherit", caretColor: "#6d28d9" },
  ".cm-line": { padding: "0 0.5rem", lineHeight: "1.7" },
  ".cm-line.md-properties-source": { fontFamily: "monospace", fontSize: "0.875em" },
  ".cm-line.md-heading-1": { fontSize: "1.8em", fontWeight: "700" },
  ".cm-line.md-heading-2": { fontSize: "1.45em", fontWeight: "650" },
  ".cm-line.md-heading-3": { fontSize: "1.2em", fontWeight: "650" },
  ".cm-line.md-heading-4, .md-strong": { fontWeight: "650" },
  ".md-emphasis": { fontStyle: "italic" },
  ".md-strike": { textDecoration: "line-through" },
  ".md-highlight": { backgroundColor: "#fef08a", borderRadius: "2px" },
  ".md-comment": { color: "#94a3b8" },
  ".md-inline-code, .cm-line.md-code-block": { fontFamily: "monospace", backgroundColor: "#f1f5f9" },
  ".md-inline-code": { borderRadius: "3px", color: "#6d28d9" },
  ".md-link": { color: "#6d28d9", textDecoration: "underline" },
  ".md-link[data-wiki-target], .md-link[data-external-href]": { cursor: "pointer" },
  ".md-image": { color: "#475569" },
  ".cm-line.md-quote": { borderLeft: "3px solid #cbd5e1", color: "#475569" },
  ".cm-line.md-callout": { borderLeft: "3px solid #8b5cf6", backgroundColor: "#f5f3ff" },
  ".md-callout-label": { color: "#6d28d9", fontWeight: "650" },
  ".md-rule": { display: "inline-block", width: "100%", borderBottom: "1px solid #cbd5e1", verticalAlign: "middle" },
  ".cm-line.md-table-header, .cm-line.md-table-row": { fontFamily: "monospace", backgroundColor: "#f8fafc" },
  ".cm-line.md-table-header": { fontWeight: "650" },
  ".md-table-cell": { display: "inline-block", whiteSpace: "pre" },
  ".md-table-divider, .md-symbol": { color: "#64748b" },
  ".md-task-checkbox": { width: "1em", height: "1em", margin: "0 0.2em 0 0", verticalAlign: "-0.12em", accentColor: "#7c3aed", cursor: "pointer" },
  ".md-task-completed": { textDecoration: "line-through", color: "#64748b" },
});
