import { useEffect, useEffectEvent, useRef, useState } from "react";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { Annotation, ChangeSet, EditorSelection, EditorState, Transaction, type SelectionRange, type Text } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { markdownDecorations, markdownEditorTheme } from "../markdown/markdown-decorations";
import { findMarkdownAnchor, markdownFrontMatter, resolveEmbed, type EmbedCandidate } from "../markdown/markdown-embedded-content";
import { markdownEnhancements, refreshMarkdownEmbeds } from "../markdown/markdown-enhancements";
import { sanitizeMarkdownUrl } from "../markdown/markdown-url";
import { canEditMarkdownTable, editMarkdownTable, type TableAction } from "../markdown/table/markdown-table";
import { markdownTablePreview } from "../markdown/table/markdown-table-preview";
import { markdownExtensions } from "../markdown/markdown-extensions";
import { MarkdownToolbar, formatSelection, primaryTools, type MarkdownTool } from "./markdown-toolbar";
import { MarkdownTableMenu } from "./markdown-table-menu";
import { MarkdownNavigation } from "./markdown-navigation";
import { rebaseMarkdownTextChange } from "../markdown/markdown-text-change";

const syncFromProps = Annotation.define<boolean>();
const typewriterScrollKey = {};
export const typewriterScrollRatio = 0.58;

export function typewriterScrollTop({
  scrollTop,
  containerTop,
  containerHeight,
  scrollHeight,
  cursorTop,
  cursorBottom,
}: {
  scrollTop: number;
  containerTop: number;
  containerHeight: number;
  scrollHeight: number;
  cursorTop: number;
  cursorBottom: number;
}) {
  if (containerHeight <= 0) return scrollTop;
  const targetY = containerTop + containerHeight * typewriterScrollRatio;
  const cursorY = (cursorTop + cursorBottom) / 2;
  const maxScrollTop = Math.max(0, scrollHeight - containerHeight);
  return Math.max(0, Math.min(maxScrollTop, scrollTop + (cursorY - targetY)));
}

function findScrollContainer(element: HTMLElement) {
  const win = element.ownerDocument.defaultView;
  if (!win) return null;
  for (let current = element.parentElement; current; current = current.parentElement) {
    const overflowY = win.getComputedStyle(current).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return current;
  }
  return element.ownerDocument.scrollingElement instanceof HTMLElement ? element.ownerDocument.scrollingElement : null;
}

function measureTypewriterScroll(view: EditorView, range: SelectionRange) {
  const container = findScrollContainer(view.dom);
  const side = range.assoc || (range.head > range.anchor ? -1 : 1);
  const coords = view.coordsAtPos(Math.min(range.head, view.state.doc.length), side);
  if (!container || !coords) return null;
  const rect = container.getBoundingClientRect();
  const nextScrollTop = typewriterScrollTop({
    scrollTop: container.scrollTop,
    containerTop: rect.top,
    containerHeight: rect.height,
    scrollHeight: container.scrollHeight,
    cursorTop: coords.top,
    cursorBottom: coords.bottom,
  });
  return { container, nextScrollTop };
}

function applyTypewriterScroll(measured: ReturnType<typeof measureTypewriterScroll>) {
  if (measured && Math.abs(measured.nextScrollTop - measured.container.scrollTop) >= 1) {
    measured.container.scrollTop = measured.nextScrollTop;
  }
}

export function typewriterScrolling() {
  let pointerSelection = false;
  return [
    EditorView.scrollHandler.of((view, range) => {
      if (pointerSelection) {
        pointerSelection = false;
        return false;
      }
      const head = Math.min(range.head, view.state.doc.length);
      const inViewport = head >= view.viewport.from && head <= view.viewport.to;
      view.requestMeasure({
        key: typewriterScrollKey,
        read: () => measureTypewriterScroll(view, range),
        write: applyTypewriterScroll,
      });
      return inViewport;
    }),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged || update.transactions.some((transaction) => transaction.scrollIntoView)) {
        pointerSelection = update.transactions.some((transaction) => transaction.isUserEvent("select.pointer"));
      }
    }),
  ];
}

function indentList(view: EditorView, direction: "in" | "out") {
  let node = syntaxTree(view.state).resolve(view.state.selection.main.head, -1);
  while (node.parent && node.name !== "ListItem") node = node.parent;
  if (node.name !== "ListItem") return false;
  return direction === "in" ? indentMore(view) : indentLess(view);
}

export function moveToSkippedLine(view: EditorView, direction: 1 | -1, extend = false) {
  const { doc, selection } = view.state;
  const range = selection.main;
  if (view.composing || selection.ranges.length !== 1 || (!extend && !range.empty)) return false;

  const currentLine = doc.lineAt(range.head);
  const moved = view.moveVertically(range, direction === 1);
  if ((doc.lineAt(moved.head).number - currentLine.number) * direction <= 1) return false;

  // Vertical movement skips rendered block widgets. Enter the adjacent source line
  // so its preview opens and the remaining lines can be reached one at a time.
  const nextLine = doc.line(currentLine.number + direction);
  const column = range.head - currentLine.from;
  const head = Math.min(nextLine.from + column, nextLine.to);
  const nextRange = extend ? EditorSelection.range(range.anchor, head, range.goalColumn)
    : EditorSelection.cursor(head, direction, undefined, range.goalColumn);
  view.dispatch({
    selection: EditorSelection.create([nextRange]),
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
    scrollIntoView: true,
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

export function MarkdownLiveEditor({ id, title, body, initialAnchor, onAnchorConsumed, replacement, headingJump, onHeadingJumpConsumed, embedDocuments, onOpenWiki, onChange }: {
  id: string;
  title: string;
  body: string;
  initialAnchor?: { name: string };
  onAnchorConsumed: (anchor: { name: string }) => void;
  replacement?: number;
  headingJump?: { position: number };
  onHeadingJumpConsumed: (jump: { position: number }) => void;
  embedDocuments: readonly EmbedCandidate[];
  onOpenWiki?: (target: string) => boolean;
  onChange: (body: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const initialBody = useRef(body);
  const notifyChange = useRef(onChange);
  const openWiki = useRef(onOpenWiki);
  const embedContext = useRef({ id, title, embedDocuments });
  const previousReplacement = useRef(replacement);
  const syncBody = useRef<((body: string, remote: boolean) => void) | null>(null);
  const consumeHeadingJump = useEffectEvent(onHeadingJumpConsumed);
  const consumeAnchor = useEffectEvent(onAnchorConsumed);
  const [inTable, setInTable] = useState(false);
  const [navigation, setNavigation] = useState<"search">();
  const [linkError, setLinkError] = useState("");

  useEffect(() => {
    notifyChange.current = onChange;
    openWiki.current = onOpenWiki;
  }, [onChange, onOpenWiki]);

  // Activity recreates the view with retained refs. Seed it before syncing edits.
  useEffect(() => {
    initialBody.current = body;
  }, [body]);

  useEffect(() => {
    if (!host.current) return;
    let compositionFrame: number | undefined;
    let pending: { base: Text; body: string; local: ChangeSet; remote: boolean } | undefined;

    function followWiki(target: string, view: EditorView) {
      const found = target.startsWith("#") ? jumpToAnchor(view, target.slice(1)) : openWiki.current?.(target) ?? false;
      setLinkError(found ? "" : "リンク先を特定できませんでした。");
      return found;
    }

    function applyBody(base: Text, body: string, local: ChangeSet, remote: boolean) {
      const changes = rebaseMarkdownTextChange(base, body, local);
      if (changes && !changes.empty) {
        view.dispatch({ changes, annotations: [syncFromProps.of(true), Transaction.addToHistory.of(!remote)] });
      }
      if (!local.empty) notifyChange.current(view.state.doc.toString());
    }

    function flushPending() {
      if (!pending) return;
      if (view.composing) {
        compositionFrame ??= requestAnimationFrame(() => {
          compositionFrame = undefined;
          flushPending();
        });
        return;
      }
      const { base, body, local, remote } = pending;
      pending = undefined;
      applyBody(base, body, local, remote);
    }
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initialBody.current,
        extensions: [
          history(),
          markdown({ base: markdownLanguage, extensions: markdownExtensions, completeHTMLTags: false }),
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
              editor.dispatch(editor.state.replaceSelection("  \n"), { userEvent: "input", scrollIntoView: true });
              return true;
            } },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "文書本文", spellcheck: "false" }),
          EditorView.domEventHandlers({
            mousedown(event, view) {
              if (event.button !== 0) return false;
              if ((!event.ctrlKey && !event.metaKey) || !(event.target instanceof Element)) return false;
              const target = event.target.closest<HTMLElement>("[data-wiki-target]")?.dataset.wikiTarget;
              if (target) {
                event.preventDefault();
                followWiki(target, view);
                return true;
              }
              const external = event.target.closest<HTMLElement>("[data-external-href]")?.dataset.externalHref;
              const safe = external ? sanitizeMarkdownUrl(external) : "";
              if (!/^https?:\/\//i.test(safe)) return false;
              event.preventDefault();
              window.open(safe, "_blank", "noopener,noreferrer");
              return true;
            },
          }),
          placeholder("本文を入力"),
          markdownDecorations,
          markdownEnhancements((target, source) => {
            const context = embedContext.current;
            return resolveEmbed(target, { id: context.id, title: context.title, body: source }, context.embedDocuments);
          }, followWiki),
          markdownTablePreview(followWiki),
          markdownEditorTheme,
          typewriterScrolling(),
          EditorView.updateListener.of((update) => {
            if (update.selectionSet || update.docChanged || update.focusChanged) {
              setInTable(canEditMarkdownTable(update.state));
            }
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(syncFromProps))) {
              if (pending) {
                pending.local = pending.local.compose(update.changes);
              } else {
                notifyChange.current(update.state.doc.toString());
              }
            }
          }),
        ],
      }),
    });
    editor.current = view;
    queueMicrotask(() => {
      if (editor.current === view) setInTable(canEditMarkdownTable(view.state));
    });
    syncBody.current = (body, remote) => {
      const doc = view.state.doc;
      if (!pending && doc.toString() === body) return;
      const normalized = view.state.toText(body).toString();
      if (pending) {
        if (pending.body !== normalized || remote) {
          pending.body = normalized;
          pending.remote = pending.remote || remote;
        }
      } else {
        pending = { base: doc, local: ChangeSet.empty(doc.length), body: normalized, remote };
      }
      flushPending();
    };
    return () => {
      editor.current = null;
      syncBody.current = null;
      if (compositionFrame !== undefined) cancelAnimationFrame(compositionFrame);
      setInTable(false);
      view.destroy();
    };
  }, []);

  useEffect(() => {
    const previous = embedContext.current;
    embedContext.current = { id, title, embedDocuments };
    if (previous.id !== id || previous.title !== title || previous.embedDocuments.length !== embedDocuments.length ||
      previous.embedDocuments.some((item, index) => {
        const next = embedDocuments[index];
        return item.id !== next.id || item.title !== next.title || (item.id !== id && item.body !== next.body);
      })) {
      editor.current?.dispatch({ effects: refreshMarkdownEmbeds.of(null) });
    }
  }, [id, title, embedDocuments]);

  useEffect(() => {
    const remote = replacement !== undefined && replacement !== previousReplacement.current;
    previousReplacement.current = replacement;
    syncBody.current?.(body, remote);
  }, [body, replacement]);

  useEffect(() => {
    if (!editor.current || !initialAnchor) return;
    jumpToAnchor(editor.current, initialAnchor.name);
    consumeAnchor(initialAnchor);
  }, [initialAnchor]);

  useEffect(() => {
    const view = editor.current;
    if (!view || !headingJump) return;
    const position = Math.min(headingJump.position, view.state.doc.length);
    view.dispatch({ selection: { anchor: position }, scrollIntoView: true, effects: EditorView.scrollIntoView(position, { y: "center" }) });
    view.focus();
    consumeHeadingJump(headingJump);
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
            view.dispatch({ changes: { from: 0, insert }, selection: { anchor: insert.length }, scrollIntoView: true, userEvent: "input.properties" });
          }} className="rounded px-2 py-1 text-xs text-violet-700">プロパティを追加</button>}
        </MarkdownToolbar>
        {navigation && <MarkdownNavigation key={navigation} body={body} mode={navigation} onJump={(from, to) => {
          const view = editor.current;
          if (!view) return;
          const clamp = (position: number) => Math.max(0, Math.min(position, view.state.doc.length));
          view.dispatch({ selection: { anchor: clamp(from), head: clamp(to ?? from) }, scrollIntoView: true });
        }} />}
      </div>
      {linkError && <p role="status" className="px-3 py-2 text-sm text-rose-700">{linkError}</p>}
      <div ref={host} className="mt-4" />
    </section>
  );
}
