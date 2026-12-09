import { useEffect, useRef, useState } from "react";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { Annotation, EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { markdownDecorations, markdownEditorTheme } from "../markdown/markdown-decorations";
import { findMarkdownAnchor, markdownFrontMatter, resolveEmbed, type EmbeddedDocument } from "../markdown/markdown-embedded-content";
import { markdownEnhancements, refreshMarkdownEmbeds } from "../markdown/markdown-enhancements";
import { canEditMarkdownTable, editMarkdownTable, type TableAction } from "../markdown/table/markdown-table";
import { markdownTablePreview } from "../markdown/table/markdown-table-preview";
import { obsidianMarkdown } from "../markdown/obsidian-markdown";
import { MarkdownToolbar, formatSelection, primaryTools, type MarkdownTool } from "./markdown-toolbar";
import { MarkdownTableMenu } from "./markdown-table-menu";
import { MarkdownNavigation } from "./markdown-navigation";

const syncFromProps = Annotation.define<boolean>();

function indentList(view: EditorView, direction: "in" | "out") {
  let node = syntaxTree(view.state).resolve(view.state.selection.main.head, -1);
  while (node.parent && node.name !== "ListItem") node = node.parent;
  if (node.name !== "ListItem") return false;
  return direction === "in" ? indentMore(view) : indentLess(view);
}

function moveToSkippedLine(view: EditorView, direction: 1 | -1, extend = false) {
  const { doc, selection } = view.state;
  const range = selection.main;
  if (view.composing || selection.ranges.length !== 1 || (!extend && !range.empty)) return false;

  const currentLine = doc.lineAt(range.head);
  const moved = view.moveVertically(range, direction === 1);
  if ((doc.lineAt(moved.head).number - currentLine.number) * direction <= 1) return false;

  // Vertical movement skips rendered block widgets. Enter the adjacent source line
  // so its preview opens and the remaining lines can be reached one at a time.
  const nextLine = doc.line(currentLine.number + direction);
  const head = direction === 1 ? nextLine.from : nextLine.to;
  view.dispatch({
    selection: extend ? EditorSelection.range(range.anchor, head, moved.goalColumn)
      : EditorSelection.cursor(head, direction, undefined, moved.goalColumn),
    scrollIntoView: true,
    userEvent: extend ? "select" : "select.keyboard",
  });
  return true;
}

function applyTableAction(view: EditorView, action: TableAction) {
  if (view.composing) return false;
  const transaction = editMarkdownTable(view.state, action);
  if (!transaction) return false;
  view.dispatch(transaction);
  view.focus();
  return true;
}

function applyTool(view: EditorView, tool: MarkdownTool) {
  const { from, to } = view.state.selection.main;
  const result = formatSelection(view.state.doc.toString(), from, to, tool);
  view.dispatch({
    changes: { from: result.from, to: result.to, insert: result.insert },
    selection: { anchor: result.selection[0], head: result.selection[1] },
    userEvent: "input",
  });
  view.focus();
  return true;
}

function jumpToAnchor(view: EditorView, anchor: string) {
  const position = findMarkdownAnchor(view.state.doc.toString(), anchor);
  if (!position) return false;
  view.dispatch({ selection: { anchor: position.from }, scrollIntoView: true });
  return true;
}

export function MarkdownLiveEditor({ id, title, body, initialAnchor, headingJump, embedDocuments, onOpenWiki, onChange }: {
  id: string;
  title: string;
  body: string;
  initialAnchor?: string;
  headingJump?: { position: number };
  embedDocuments: readonly EmbeddedDocument[];
  onOpenWiki?: (target: string) => boolean;
  onChange: (body: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const initialBody = useRef(body);
  const notifyChange = useRef(onChange);
  const openWiki = useRef(onOpenWiki);
  const embedContext = useRef({ id, title, embedDocuments });
  const [inTable, setInTable] = useState(false);
  const [navigation, setNavigation] = useState<"search">();
  const [linkError, setLinkError] = useState("");

  useEffect(() => {
    notifyChange.current = onChange;
    openWiki.current = onOpenWiki;
  }, [onChange, onOpenWiki]);

  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initialBody.current,
        extensions: [
          history(),
          markdown({ base: markdownLanguage, extensions: obsidianMarkdown, completeHTMLTags: false }),
          keymap.of([
            { key: "ArrowDown", run: (view) => moveToSkippedLine(view, 1), shift: (view) => moveToSkippedLine(view, 1, true) },
            { key: "ArrowUp", run: (view) => moveToSkippedLine(view, -1), shift: (view) => moveToSkippedLine(view, -1, true) },
            { key: "Mod-b", run: (editor) => applyTool(editor, primaryTools.bold) },
            { key: "Mod-i", run: (editor) => applyTool(editor, primaryTools.italic) },
            { key: "Mod-k", run: (editor) => applyTool(editor, primaryTools.link) },
            { key: "Mod-Shift-z", run: redo },
            { key: "Mod-f", run: () => { setNavigation("search"); return true; } },
            { key: "Tab", run: (editor) => applyTableAction(editor, "next") || indentList(editor, "in") },
            { key: "Shift-Tab", run: (editor) => applyTableAction(editor, "previous") || indentList(editor, "out") },
            { key: "Shift-Enter", run: (editor) => {
              editor.dispatch(editor.state.replaceSelection("  \n"), { userEvent: "input" });
              return true;
            } },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "文書本文", spellcheck: "false" }),
          EditorView.domEventHandlers({
            mousedown(event, view) {
              if ((!event.ctrlKey && !event.metaKey) || !(event.target instanceof Element)) return false;
              const target = event.target.closest<HTMLElement>("[data-wiki-target]")?.dataset.wikiTarget;
              if (!target) return false;
              event.preventDefault();
              const found = target.startsWith("#") ? jumpToAnchor(view, target.slice(1)) : openWiki.current?.(target);
              setLinkError(found ? "" : "リンク先を特定できませんでした。");
              return true;
            },
          }),
          placeholder("本文を入力"),
          markdownDecorations,
          markdownEnhancements((target, source) => {
            const context = embedContext.current;
            return resolveEmbed(target, { id: context.id, title: context.title, body: source }, context.embedDocuments);
          }),
          markdownTablePreview,
          markdownEditorTheme,
          EditorView.updateListener.of((update) => {
            if (update.selectionSet || update.docChanged || update.focusChanged) {
              setInTable(canEditMarkdownTable(update.state));
            }
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(syncFromProps))) {
              notifyChange.current(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    const previous = embedContext.current;
    embedContext.current = { id, title, embedDocuments };
    if (previous.id !== id || previous.title !== title || previous.embedDocuments.length !== embedDocuments.length ||
      previous.embedDocuments.some((item, index) => item !== embedDocuments[index])) {
      editor.current?.dispatch({ effects: refreshMarkdownEmbeds.of(null) });
    }
  }, [id, title, embedDocuments]);

  useEffect(() => {
    if (editor.current && initialAnchor) jumpToAnchor(editor.current, initialAnchor);
  }, [initialAnchor]);

  useEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === body) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: body },
      annotations: [syncFromProps.of(true), Transaction.addToHistory.of(false)],
    });
  }, [body]);

  useEffect(() => {
    const view = editor.current;
    if (!view || !headingJump) return;
    const position = Math.min(headingJump.position, view.state.doc.length);
    view.dispatch({ selection: { anchor: position }, effects: EditorView.scrollIntoView(position, { y: "center" }) });
    view.focus();
  }, [headingJump]);

  return (
    <section aria-label="ライブプレビュー">
      <div className="sticky top-0 z-10 rounded-lg border border-slate-200 bg-white shadow-sm">
        <MarkdownToolbar onApply={(tool) => {
          if (editor.current) applyTool(editor.current, tool);
        }}>
          {inTable && <MarkdownTableMenu onEdit={(action) => {
            if (editor.current) applyTableAction(editor.current, action);
          }} />}
          <button type="button" aria-expanded={navigation === "search"} onClick={() => setNavigation(navigation === "search" ? undefined : "search")}
            className="rounded px-2 py-1 text-xs text-violet-700">文書内検索</button>
          {!markdownFrontMatter(body) && <button type="button" onClick={() => {
            const view = editor.current;
            if (!view || markdownFrontMatter(view.state.doc.toString())) return;
            const insert = "---\n---\n\n";
            view.dispatch({ changes: { from: 0, insert }, selection: { anchor: insert.length }, userEvent: "input.properties" });
          }} className="rounded px-2 py-1 text-xs text-violet-700">プロパティを追加</button>}
        </MarkdownToolbar>
        {navigation && <MarkdownNavigation key={navigation} body={body} mode={navigation} onJump={(from, to) => {
          const view = editor.current;
          if (!view) return;
          view.dispatch({ selection: { anchor: from, head: to ?? from }, scrollIntoView: true });
        }} />}
      </div>
      {linkError && <p role="status" className="px-3 py-2 text-sm text-rose-700">{linkError}</p>}
      <div ref={host} className="mt-4" />
    </section>
  );
}
