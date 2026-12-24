import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { undoDepth } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Children, createElement, isValidElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "yaml";

import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();

const { MarkdownProperties } = await import("../src/features/documents/components/markdown-properties.tsx");
const { MarkdownPreview, previewLineAt, splitMarkdownPreview } = await import("../src/features/documents/components/markdown-preview.tsx");
const { moveToSkippedLine, typewriterScrolling, typewriterScrollRatio, typewriterScrollTop } = await import("../src/features/documents/components/markdown-live-editor.tsx");
const { DocumentBacklinks } = await import("../src/features/documents/components/document-backlinks.tsx");
const { markdownEnhancements } = await import("../src/features/documents/markdown/markdown-enhancements.tsx");
const { MarkdownTableCellPreview } = await import("../src/features/documents/components/markdown-table-cell-preview.tsx");
const { handleTableCellClick, markdownTablePreview } = await import("../src/features/documents/markdown/table/markdown-table-preview.ts");
const { markdownDecorations } = await import("../src/features/documents/markdown/markdown-decorations.ts");
const { markdownExtensions } = await import("../src/features/documents/markdown/markdown-extensions.ts");
const { findMarkdownAnchor, resolveEmbed } = await import("../src/features/documents/markdown/markdown-embedded-content.ts");
const { useDocumentPanes } = await import("../src/features/documents/hooks/use-document-panes.ts");
const { createDocumentRequest, documentChangesChannel, documentChangesTabId } = await import("../src/features/documents/api/documents-api.ts");
const { mergeDocumentList, onDocumentListMessage, useDocumentListSync } = await import("../src/features/documents/hooks/use-document-list-sync.ts");
const { loadedDocument, needsDocumentBody } = await import("../src/features/documents/hooks/use-document-contents.ts");
const { DocumentEditor } = await import("../src/features/documents/components/document-editor.tsx");
const { historyRecordResult, resolveHistoryComparison } = await import("../src/features/documents/components/document-history.tsx");
const { closeTabs, emptyTabs, moveTab, removeDocument, selectInPane, selectTab, setReading, togglePin } = await import("../src/features/documents/navigation/document-pane-state.ts");
const { DocumentPane, DocumentSyncError } = await import("../src/features/documents/components/document-pane.tsx");
const { DocumentRecovery } = await import("../src/features/documents/components/document-recovery.tsx");
const { restoreDocumentDraft, matchesLoadedDocument, tryPurgeDocumentDrafts } = await import("../src/features/documents/hooks/use-document-drafts.ts");
const { SignOutDrafts } = await import("../src/features/auth/components/sign-out-drafts.tsx");
const { discardDocumentDraftsAfterSignOut, discardStoredDraft, listDocumentDrafts, documentDraftKeys, documentDraftStoragePrefix, purgeDocumentDrafts,
  readDocumentDraft, writeDocumentDraft } = await import("../src/lib/document-draft-storage.ts");
hooks.deregister();
const documentRequest = createDocumentRequest("/api/documents");

test("a kept draft can be read and discarded even when it cannot be saved", () => {
  const record = { key: "drafts/a/session", value: "", changedAt: 0, draft: { title: "Draft", body: "kept text", revision: 1 } };
  const saved = { id: "a", title: "Saved", body: "saved text", revision: 1 };
  const findSelect = (node) => {
    if (!isValidElement(node)) return;
    if (node.type === "select") return node;
    return Children.toArray(node.props.children).map(findSelect).find(Boolean);
  };
  // 下書きを選んだあとの表示を確かめる。
  function Selected(props) {
    const tree = DocumentRecovery(props);
    const select = findSelect(tree);
    if (!select.props.value) select.props.onChange({ target: { value: record.key } });
    return tree;
  }
  const render = (onRecover, current = saved) => renderToStaticMarkup(createElement(Selected, { saved: current, records: [record], onRecover, onDiscard() {} }));
  const readOnly = render();
  assert.match(readOnly, /kept text/);
  assert.match(readOnly, /この下書きを破棄/);
  assert.doesNotMatch(readOnly, /復元して保存/);
  assert.match(render(() => {}), /復元して保存/);
  // 文書が削除されていれば、比べる相手も保存先もない。下書きの確認と破棄だけができる。
  const missing = render(() => {}, null);
  assert.match(missing, /kept text/);
  assert.match(missing, /この下書きを破棄/);
  assert.doesNotMatch(missing, /復元して保存|保存済み|閲覧のみ/);
});

test("selecting the right document in either pane preserves the split", () => {
  const panes = { left: selectTab(emptyTabs, "a"), right: selectTab(emptyTabs, "b") };
  for (const active of ["left", "right"]) {
    const next = selectInPane(panes, active, "b");
    assert.equal(next.right.activeId, "b");
    assert.deepEqual(next.right.ids, ["b"]);
    assert.equal(next.left.activeId, active === "left" ? "b" : "a");
  }
});

test("right tabs switch, move, pin and close independently", () => {
  let tabs = selectTab(selectTab(selectTab(emptyTabs, "a"), "b"), "c");
  tabs = moveTab(togglePin(selectTab(tabs, "b"), "b"), "b", -1);
  assert.deepEqual(tabs.ids, ["b", "a", "c"]);
  assert.equal(tabs.activeId, "b");
  assert.equal(closeTabs(tabs, "b").activeId, "a");
  tabs = closeTabs(selectTab(tabs, "c"));
  assert.deepEqual(tabs.ids, ["b"]);
  assert.equal(tabs.activeId, "b");
  assert.deepEqual(closeTabs(tabs, "b"), { ...emptyTabs, activeId: undefined });
});

test("reading survives tab switches only in its pane and resets on close", () => {
  const left = selectTab(emptyTabs, "a");
  const right = setReading(left, "a", true);
  const switched = selectTab(selectTab(right, "b"), "a");
  assert.deepEqual(left.readingIds, []);
  assert.deepEqual(switched.readingIds, ["a"]);
  assert.deepEqual(selectTab(closeTabs(switched, "a"), "a").readingIds, []);
  assert.deepEqual(closeTabs(switched).readingIds, []);
  assert.deepEqual(closeTabs(togglePin(switched, "a")).readingIds, ["a"]);
});

test("deleting a shared document clears both panes and selects the next right tab", () => {
  const shared = togglePin(setReading(selectTab(emptyTabs, "a"), "a", true), "a");
  const right = selectTab(selectTab(shared, "b"), "a");
  const next = removeDocument({ left: shared, right }, "a");
  assert.deepEqual(next.left, { ...emptyTabs, activeId: undefined });
  assert.deepEqual(next.right, selectTab(emptyTabs, "b"));
  assert.equal(removeDocument(next, "b").right.activeId, undefined);
});

test("deleting a tab selects neighbors only in the visible vault", () => {
  const left = selectTab(selectTab(emptyTabs, "other"), "deleted");
  const right = selectTab(selectTab(selectTab(emptyTabs, "local"), "other"), "deleted");
  const next = removeDocument({ left, right }, "deleted", {
    left: ["deleted"], right: ["local", "deleted"],
  });
  assert.equal(next.left.activeId, undefined);
  assert.equal(next.right.activeId, "local");
  assert.ok(next.left.ids.includes("other"));
});

test("opening a heading in another document preserves the source reading view", () => {
  const pane = DocumentPane({
    entry: { id: "a", title: "A", body: "[[B#見出し]]" },
    reading: true,
    onReadingChange: () => assert.fail("source reading mode changed"),
    onOpenWiki: (target) => target === "B#見出し",
  });
  const content = pane.props.children[2];
  const article = content.props.children.find((child) => child?.type === "article");
  const preview = article.props.children.find((child) => child.type === MarkdownPreview);
  assert.equal(preview.props.onOpenWiki("B#見出し"), true);
});

test("reading stays closed after consuming a rename, heading jump or anchor", () => {
  for (const [prop, callback, request] of [
    ["renameRequest", "onRenameConsumed", 1],
    ["anchor", "onAnchorConsumed", { name: "見出し" }],
    ["headingJump", "onHeadingJumpConsumed", { position: 8 }],
  ]) {
    const visibility = [];
    function PaneUnderTest() {
      const [step, setStep] = useState(0);
      const [pending, setPending] = useState();
      const [reading, onReadingChange] = useState(false);
      const pane = DocumentPane({
        reading, onReadingChange,
        entry: { id: "doc", title: "Note", body: "" },
        [prop]: pending,
        [callback]: (value) => {
          assert.equal(value, request);
          setPending(undefined);
        },
      });
      const [header, , content] = pane.props.children;
      const actions = header.props.children.find((child) => child?.props?.onReading);
      const editor = content.props.children.find((child) => child?.props?.hidden !== undefined);
      visibility.push(editor.props.hidden);
      if (step === 0) actions.props.onReading();
      if (step === 1) setPending(request);
      if (step === 2) {
        const props = editor.props.children.props;
        props[callback](props[prop]);
      }
      if (step === 3) assert.equal(editor.props.children.props[prop], undefined);
      else setStep(step + 1);
      return null;
    }
    renderToStaticMarkup(createElement(PaneUnderTest));
    assert.deepEqual(visibility, [false, true, false, false]);
  }
});

test("Activity replays editor effects with the latest body and no undo to the initial body", async () => {
  // Only intercept the isolated editor import. Keep real React refs and CodeMirror state/history.
  const url = new URL("../src/features/documents/components/markdown-live-editor.tsx", import.meta.url).href;
  const replay = url + "#activity";
  const fixture = "data:text/javascript," + encodeURIComponent(`
    export * from "${import.meta.resolve("react")}";
    export const effects = [];
    export function useEffect(effect) { effects.push(effect); }
    import { EditorView as View } from "${import.meta.resolve("@codemirror/view")}";
    export * from "${import.meta.resolve("@codemirror/view")}";
    export let view;
    export class EditorView extends View {
      constructor({ state }) {
        return view = {
          state, destroy() {},
          dispatch(spec) { this.state = this.state.update(spec).state; },
        };
      }
    }
  `);
  const loader = registerTypeScriptHooks();
  const mock = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === replay && ["react", "@codemirror/view"].includes(specifier)) {
        return { url: fixture, shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(id, context, next) { return next(id === replay ? url : id, context); },
  });
  try {
    const { MarkdownLiveEditor } = await import(replay);
    const editor = await import(fixture);
    const renders = [];
    function EditorUnderTest() {
      const [body, setBody] = useState("initial");
      editor.effects.length = 0;
      const element = MarkdownLiveEditor({ body, embedDocuments: [] });
      const host = element.props.children.find((child) => child?.props?.ref);
      renders.push({ host: host.props.ref, effects: [...editor.effects] });
      if (body === "initial") setBody("edited");
      return null;
    }
    renderToStaticMarkup(createElement(EditorUnderTest));
    assert.equal(renders.length, 2);
    assert.equal(renders[0].host, renders[1].host);
    for (const [index, { host, effects }] of renders.entries()) {
      host.current = {};
      const cleanup = effects.map((effect) => effect());
      assert.equal(editor.view.state.doc.toString(), index === 0 ? "initial" : "edited");
      assert.equal(undoDepth(editor.view.state), 0);
      for (const dispose of cleanup) dispose?.();
    }
  } finally {
    mock.deregister();
    loader.deregister();
  }
});

test("cell reference definitions never leak paragraphs or swallow later links", () => {
  const long = "x".repeat(1000);
  const references = new Map([
    ["site", "https://example.test/a(b"], ["a", "https://example.test/a(b"],
    ["b", "<https://example.test/ok>"], ["bad", "https://example.test/\x7f"],
    [long, "https://example.test/long"], ["invalid", "https://example.test/a>b"],
  ]);
  const render = (text) => {
    const html = renderToStaticMarkup(createElement(MarkdownTableCellPreview, { text, references }));
    assert.doesNotMatch(html, /<p\b/);
    return html;
  };
  assert.ok(render("[site]").includes('data-external-href="https://example.test/a(b"'));
  assert.equal(render("`[site]`"), "<code>[site]</code>");
  for (const label of ["bad", long, "invalid"]) assert.equal(render("[" + label + "]"), "[" + label + "]");
  assert.ok(render("[a][b]").includes('data-external-href="https://example.test/ok"'));
});

test("unparsed trailing definitions resolve in the first table and live paragraph", () => {
  const extensions = markdownTablePreview();
  const doc = "---\n[ref]: https://hidden.test\n---\n\n| [cell][ref] |\n| --- |\n\n[body][ref]\n\n" +
    "paragraph\n\n".repeat(12000) + "[ref]: https://example.test";
  const state = EditorState.create({
    doc, extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions }), extensions, markdownDecorations],
  });
  assert.ok(syntaxTree(state).length < state.doc.length);
  const widget = state.field(extensions[0]).decorations.iter().value.spec.widget;
  const html = renderToStaticMarkup(createElement(MarkdownTableCellPreview, {
    text: widget.table.rows[0][0].text, references: widget.references,
  }));
  assert.ok(html.includes('data-external-href="https://example.test"'));
  const viewport = { from: 0, to: 100 };
  const plugin = markdownDecorations.create({ state, viewport, visibleRanges: [viewport], hasFocus: false });
  const links = [];
  plugin.decorations.between(doc.indexOf("[body]"), 100, (_, __, item) => {
    if (item.spec.attributes) links.push(item.spec.attributes["data-external-href"]);
  });
  assert.ok(links.includes("https://example.test"));
});

test("duplicate history keeps the typed message and reports the duplicate", () => {
  assert.deepEqual(historyRecordResult(false, "  note "), { message: "  note ", error: "この版はすでに記録されています。" });
  assert.deepEqual(historyRecordResult(true, "note"), { message: "", error: "" });
});

test("deletion reports failure to purge persistent drafts", (context) => {
  const { storage } = mockDraftStorage(context);
  writeDocumentDraft(documentDraftStoragePrefix("deleted") + "file/session", "persistent");
  context.mock.method(storage, "removeItem", () => { throw new DOMException("Denied", "SecurityError"); });
  assert.equal(tryPurgeDocumentDrafts("deleted", "file"), false);
});

test("preview preserves indented code directly after LF or CRLF front matter", () => {
  for (const newline of ["\n", "\r\n"]) {
    const body = ["---", "title: test", "---", "", "    sample()"].join(newline);
    assert.equal(splitMarkdownPreview(body).markdown, "    sample()");
    assert.match(renderToStaticMarkup(createElement(MarkdownPreview, { body })), /<pre><code>sample\(\)/);
  }
});

test("invalid numeric input restores the property without writing null", (context) => {
  const change = context.mock.fn();
  const field = renderProperties("count: 42", change).fields.get("count");
  const target = { value: "", validity: { badInput: true } };
  field.props.onBlur({ target });
  assert.equal(target.value, "42");
  assert.equal(change.mock.callCount(), 0);
});

test("history comparisons fall back when a page disappears or the active revision matches", () => {
  const versions = [{ revision: 3 }, { revision: 2 }];
  assert.equal(resolveHistoryComparison("1", versions, 3), "previous");
  assert.equal(resolveHistoryComparison("3", versions, 3), "previous");
  assert.equal(resolveHistoryComparison("2", versions, 3), "2");
  assert.equal(resolveHistoryComparison("saved", versions, 3), "saved");
});

test("closing an invisible active tab does not select an unrelated visible tab", () => {
  const tabs = selectTab(selectTab(emptyTabs, "other"), "hidden");
  assert.equal(closeTabs(tabs, "hidden", ["other"]).activeId, undefined);
});

test("trailing title spaces stay local and external titles replace them", (context) => {
  const onChange = context.mock.fn();
  const displayed = [];
  function Editor() {
    const [step, advance] = useState(0);
    const content = { title: step < 2 ? "Title" : "Restored", body: "" };
    const input = DocumentEditor({ content, onChange }).props.children[0];
    displayed.push(input.props.value);
    if (step === 0) input.props.onChange({ target: { value: "Title " } });
    if (step < 2) advance(step + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Editor));
  assert.deepEqual(displayed, ["Title", "Title ", "Restored"]);
  assert.equal(onChange.mock.callCount(), 0);
});

test("closing the left tab before the URL changes keeps it closed", () => {
  function Tabs() {
    const [step, advance] = useState(0);
    const [panes, setPanes] = useDocumentPanes(step === 0 || step >= 4 ? "b" : "a");
    if (step === 2) {
      assert.deepEqual(panes.left.ids, ["b", "a"]);
      setPanes({ ...panes, left: closeTabs(panes.left, "a") });
    }
    if (step >= 3) assert.deepEqual(panes.left.ids, ["b"]);
    if (step < 5) advance(step + 1);
    return panes.left.activeId;
  }
  assert.equal(renderToStaticMarkup(createElement(Tabs)), "b");
});

async function mountListSync(context, apply) {
  const url = new URL("../src/features/documents/hooks/use-document-list-sync.ts", import.meta.url).href;
  const isolated = url + "#" + encodeURIComponent(context.name);
  const fixture = "data:text/javascript," + encodeURIComponent(`
    export * from "${import.meta.resolve("react")}";
    export let mount;
    export function useEffect(effect) { mount = effect; }
  `);
  const loader = registerTypeScriptHooks();
  const mock = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === isolated && specifier === "react") return { url: fixture, shortCircuit: true };
      return next(specifier, context);
    },
    load(id, context, next) { return next(id === isolated ? url : id, context); },
  });
  context.after(() => { mock.deregister(); loader.deregister(); });
  const { useDocumentListSync } = await import(isolated);
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  let cleanup;
  context.after(() => {
    cleanup?.();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  let refresh;
  function List() {
    refresh = useDocumentListSync(documentRequest, apply);
    return null;
  }
  renderToStaticMarkup(createElement(List));
  cleanup = (await import(fixture)).mount();
  return refresh;
}

test("local changes abort and retry a pending list-only refresh", async (context) => {
  const apply = context.mock.fn();
  const refresh = await mountListSync(context, apply);
  const entries = [{ id: "new" }];
  const fetch = context.mock.method(globalThis, "fetch", async () => Response.json({ folders: [], entries }));
  fetch.mock.mockImplementationOnce((path, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const request = refresh();
  window.dispatchEvent(new Event(documentChangesChannel));
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
  await request;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(apply.mock.calls.map((call) => call.arguments), [[[], entries, undefined]]);
});

test("local changes during document refresh discard stale lists and trigger a follow-up", async (context) => {
  const loaded = { id: "a", body: "updated" };
  const latest = { folders: [{ id: "folder" }], entries: [loaded, { id: "new" }] };
  let lists = 0;
  context.mock.method(globalThis, "fetch", async (path) => {
    if (path.endsWith("/contents")) return Response.json([loaded]);
    return Response.json(++lists === 1 ? { folders: [], entries: [] } : latest);
  });
  const apply = context.mock.fn();
  const refresh = await mountListSync(context, apply);
  const request = refresh("a");
  window.dispatchEvent(new Event(documentChangesChannel));
  assert.deepEqual(await request, loaded);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(apply.mock.calls.map((call) => call.arguments), [
    [undefined, undefined, loaded], [latest.folders, latest.entries, undefined],
  ]);
});

test("only another tab's message refreshes the document list", async (context) => {
  const apply = context.mock.fn();
  const fetch = context.mock.method(globalThis, "fetch", async () => Response.json({ folders: [], entries: [] }));
  let refresh;
  function ListUnderTest() {
    refresh = useDocumentListSync(documentRequest, apply);
    return null;
  }
  renderToStaticMarkup(createElement(ListUnderTest));
  const synchronize = context.mock.fn(() => refresh());
  onDocumentListMessage(documentChangesTabId, synchronize);
  assert.equal(synchronize.mock.callCount(), 0);
  onDocumentListMessage("other-tab", synchronize);
  assert.equal(synchronize.mock.callCount(), 1);
  await synchronize.mock.calls[0].result;
  assert.deepEqual(fetch.mock.calls.map((call) => call.arguments[0]), ["/api/documents"]);
  assert.deepEqual(apply.mock.calls[0].arguments, [[], [], undefined]);
});

test("empty slugs never create anchors and heading matches normalize NFC", () => {
  const body = "## !!!\n## ???\n## \u304c\u3063\u3053\u3046";
  assert.equal(findMarkdownAnchor(body, ""), undefined);
  assert.equal(findMarkdownAnchor(body, "-1"), undefined);
  const nfd = "\u304b\u3099\u3063\u3053\u3046";
  assert.deepEqual(findMarkdownAnchor(body, nfd), { from: body.lastIndexOf("##"), to: body.length });
  const slugBody = body + " A";
  assert.deepEqual(findMarkdownAnchor(slugBody, nfd + "-a"), { from: body.lastIndexOf("##"), to: slugBody.length });
});

function renderProperties(source, onChange) {
  const fields = new Map();
  function findField(element) {
    if (!isValidElement(element)) return;
    const label = element.props["aria-label"];
    if (label) fields.set(label, element);
    Children.forEach(element.props.children, findField);
  }
  function PropertiesUnderTest() {
    const properties = MarkdownProperties({ source, onChange });
    findField(properties);
    return properties;
  }
  const markup = renderToStaticMarkup(createElement(PropertiesUnderTest));
  return { markup, fields };
}

test("multiline list entries keep their boundaries and original line endings", (context) => {
  for (const newline of ["\r", "\n", "\r\n"]) {
    const first = "One" + newline + "Two";
    const source = "items: " + JSON.stringify([first, "Three"]);
    const onChange = context.mock.fn();
    const { fields } = renderProperties(source, onChange);
    for (const [label, value] of [["items 1", "One\nTwo"], ["items 2", "Three"]]) {
      const field = fields.get(label);
      assert.equal(field.type, "textarea");
      field.props.onBlur({ target: { value } });
    }
    assert.equal(onChange.mock.callCount(), 0);
    fields.get("items 2").props.onBlur({ target: { value: "Four" } });
    assert.equal(onChange.mock.callCount(), 1);
    assert.deepEqual(parse(onChange.mock.calls[0].arguments[0]).items, [first, "Four"]);
    const { markup } = renderProperties(source);
    assert.match(markup, /<li class="[^"]*whitespace-pre-wrap break-words[^"]*">One\nTwo<\/li>/);
    assert.doesNotMatch(markup, /<textarea/);
  }
});

test("multiline list controls add and remove individual entries", () => {
  let source = 'items: ["One\\rTwo", "Three"]';
  const update = (next) => { source = next; };
  renderProperties(source, update).fields.get("itemsに項目を追加").props.onClick();
  assert.deepEqual(parse(source).items, ["One\rTwo", "Three", ""]);
  renderProperties(source, update).fields.get("items 2を削除").props.onClick();
  assert.deepEqual(parse(source).items, ["One\rTwo", ""]);
});

test("unchanged single-line lists preserve spaces and empty entries on blur", (context) => {
  const onChange = context.mock.fn();
  for (const items of [[" a ", "Three"], ["One", "", "Three"]]) {
    const { fields } = renderProperties("items: " + JSON.stringify(items), onChange);
    const field = fields.get("items");
    assert.equal(field.type, "textarea");
    assert.equal(field.props.defaultValue, items.join("\n"));
    field.props.onBlur({ target: { value: items.join("\n") } });
    assert.equal(onChange.mock.callCount(), 0);
  }
});

test("quoted YAML line endings survive an unchanged blur and remain visible in read mode", (context) => {
  const onChange = context.mock.fn();
  for (const newline of ["\\r\\n", "\\r"]) {
    const source = 'summary: "First' + newline + 'Second"';
    const field = renderProperties(source, onChange).fields.get("summary");
    assert.equal(field.type, "textarea");
    field.props.onBlur({ target: { value: "First\nSecond" } });
    assert.equal(onChange.mock.callCount(), 0);
    assert.match(renderProperties(source).markup, /<span class="[^"]*whitespace-pre-wrap[^"]*">First\nSecond<\/span>/);
  }
});

test("multiline YAML properties keep line breaks and only save edits on blur", (context) => {
  const onChange = context.mock.fn();
  const source = "summary: |\n  First line\n  Second line\n";
  const { markup, fields } = renderProperties(source, onChange);
  const field = fields.get("summary");
  assert.match(markup, /<textarea[^>]*aria-label="summary"[^>]*>First line\nSecond line\n<\/textarea>/);
  field.props.onBlur({ target: { value: field.props.defaultValue } });
  assert.equal(onChange.mock.callCount(), 0);
  field.props.onBlur({ target: { value: "Edited line\nSecond line\n" } });
  assert.equal(onChange.mock.callCount(), 1);
  assert.match(onChange.mock.calls[0].arguments[0], /summary: \|\n  Edited line\n  Second line/);
});

test("heading anchors fall back to slugs and disambiguate repeated headings", () => {
  const body = "[移動](#target-heading)\n\n## Target Heading!\nOne\n\n## Target Heading!\nTwo\n\n## 次 の見出し\n";
  const first = body.indexOf("## Target Heading!");
  const second = body.lastIndexOf("## Target Heading!");
  const last = body.indexOf("## 次");
  assert.deepEqual(findMarkdownAnchor(body, "target-heading"), { from: first, to: second });
  assert.deepEqual(findMarkdownAnchor(body, "target-heading-1"), { from: second, to: last });
  assert.deepEqual(findMarkdownAnchor(body, "次-の見出し"), { from: last, to: body.length });
  const withExactHeading = body + "\n## target-heading\nExact match";
  assert.deepEqual(findMarkdownAnchor(withExactHeading, "target-heading"), {
    from: withExactHeading.lastIndexOf("## target-heading"), to: withExactHeading.length,
  });
});

test("anchor lookup skips YAML and keeps offsets into the original Markdown", () => {
  for (const newline of ["\n", "\r\n"]) {
    const body = ["---", "title: Hidden", "---", "", "# Visible", "", "Text ^block", "", "# Next"].join(newline);
    assert.equal(findMarkdownAnchor(body, "title: Hidden"), undefined);
    assert.deepEqual(findMarkdownAnchor(body, "Visible"), { from: body.indexOf("# Visible"), to: body.indexOf("# Next") });
    const block = findMarkdownAnchor(body, "^block");
    assert.equal(body.slice(block.from, block.to), "Text ");
  }
});

test("live preview omits math blocks overlapping fenced code or containing multiple delimiters on one line", () => {
  const extensions = markdownEnhancements(() => undefined, () => false);
  const getMath = (doc) => EditorState.create({
    doc, extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions }), extensions],
  }).field(extensions[0]).items.filter((item) => item.kind === "math" && item.block).map((item) => item.source);

  assert.deepEqual(getMath("$$\na\n" + "\x60\x60\x60text\nexample\n\x60\x60\x60" + "\nb\n$$"), []);
  assert.deepEqual(getMath("$$a$$ + $$b$$"), []);
  for (const prefix of ["~~~\n$$\n~~~", "---\n$$\n---", "    $$"]) {
    assert.deepEqual(getMath(prefix + "\n\n$$\na\n\n    b\n$$\nordinary\n$$\nc\n$$"), ["a\n\n    b", "c"]);
  }
  assert.deepEqual(getMath("$$a$$\n\n$$\nb\n$$"), ["a", "b"]);
});

test("live table cells render document links, sanitize URLs and hide comments", () => {
  const render = (text) => renderToStaticMarkup(createElement(MarkdownTableCellPreview, { text }));
  const hint = "Ctrl / ⌘ + クリックで開く";
  const link = (target, label) => `<span class="cursor-pointer text-violet-700 underline" data-wiki-target="${target}" title="${hint}">${label}</span>`;
  assert.equal(render("[[テスト]]"), link("テスト", "テスト"));
  assert.equal(render("[[テスト\\|別名]]"), link("テスト", "別名"));
  assert.equal(render("[議事録](議事録.md)"), link("議事録.md", "議事録"));
  assert.equal(
    render("[外部](https://example.com)"),
    `<span class="cursor-pointer text-violet-700 underline" data-external-href="https://example.com" title="${hint}">外部</span>`,
  );
  assert.equal(render("[危険](javascript:alert(1))"), "<span>危険</span>");
  assert.equal(render("[x](/documents)"), "<span>x</span>");
  assert.equal(render("[x](artisync-embed:Foo)"), "<span>x</span>");
  assert.equal(render("[x](file.txt)"), "<span>x</span>");
  assert.equal(render("表示%%hidden%%"), "表示");
});

test("table clicks finish the active cell before opening a link or editing", () => {
  function click(keys, link) {
    const calls = [];
    handleTableCellClick({ ctrlKey: false, metaKey: false, ...keys }, link, {
      finish: () => calls.push("finish"),
      openWiki: (target) => calls.push(["wiki", target]),
      openExternal: (...args) => calls.push(["open", ...args]),
      edit: () => calls.push("edit"),
    });
    return calls;
  }
  const wiki = { wikiTarget: "議事録.md" };
  const external = { externalHref: "https://example.com" };
  for (const keys of [{ ctrlKey: true }, { metaKey: true }]) {
    assert.deepEqual(click(keys, wiki), ["finish", ["wiki", "議事録.md"]]);
    assert.deepEqual(click(keys, external), ["finish", ["open", external.externalHref, "_blank", "noopener,noreferrer"]]);
    assert.deepEqual(click(keys, { externalHref: "javascript:alert(1)" }), ["finish", "edit"]);
  }
  assert.deepEqual(click({}, wiki), ["finish", "edit"]);
  assert.deepEqual(click({}, external), ["finish", "edit"]);
});

function liveLinkAttributes(doc, to = doc.length) {
  const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions })] });
  const decorations = markdownDecorations.create({ state, viewport: { from: 0, to }, hasFocus: false }).decorations;
  const attrs = [];
  for (let cursor = decorations.iter(); cursor.value; cursor.next()) {
    const spec = cursor.value.spec;
    if (spec.class === "md-link") attrs.push(spec.attributes ?? null);
  }
  return attrs;
}

test("live links resolve full, collapsed and shortcut references outside the viewport", () => {
  const hint = "Ctrl / ⌘ + クリックで開く";
  const visible = "[参照][note] [外部][ext] [collapsed][] [shortcut]";
  const doc = visible + "\n\n[note]: 議事録.md\n[ext]: https://example.com\n[collapsed]: Note.md\n[shortcut]: #sec";
  assert.deepEqual(liveLinkAttributes(doc, visible.length), [
    { "data-wiki-target": "議事録.md", title: hint },
    { "data-external-href": "https://example.com", title: hint },
    { "data-wiki-target": "Note.md", title: hint },
    { "data-wiki-target": "#sec", title: hint },
  ]);
});

test("live editor link decorations attach target, external href, and click hint", () => {
  const doc = "[[テスト]] [議事録](議事録.md) [移動](#sec) [外部](https://example.com) [危険](javascript:alert(1))";
  const attrs = liveLinkAttributes(doc);
  const hint = "Ctrl / ⌘ + クリックで開く";
  assert.deepEqual(attrs, [
    { "data-wiki-target": "テスト", title: hint },
    { "data-wiki-target": "議事録.md", title: hint },
    { "data-wiki-target": "#sec", title: hint },
    { "data-external-href": "https://example.com", title: hint },
    null,
  ]);
});

test("live table previews skip tables inside the YAML front matter", () => {
  const extensions = markdownTablePreview();
  const doc = "---\n\n| Hidden |\n| --- |\n\n---\n\n| Visible |\n| --- |";
  const state = EditorState.create({
    doc, extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions }), extensions],
  });
  const tables = state.field(extensions[0]).decorations.iter();
  assert.equal(tables.from, doc.indexOf("| Visible |"));
  tables.next();
  assert.equal(tables.value, null);
});

test("table links follow document references and update when only the definition changes", () => {
  const extensions = markdownTablePreview();
  const doc = "---\n[site]: https://hidden.test\n---\n\n| [x][SITE] |\n| --- |\n\n[site]: https://example.test";
  const state = EditorState.create({
    doc, extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions }), extensions],
  });
  const widget = (state) => state.field(extensions[0]).decorations.iter().value.spec.widget;
  const render = (item) => renderToStaticMarkup(createElement(MarkdownTableCellPreview, {
    text: item.table.rows[0][0].text, references: item.references,
  }));
  const before = widget(state);
  assert.match(render(before), /data-external-href="https:\/\/example.test"/);
  const after = widget(state.update({ changes: { from: doc.lastIndexOf("https:"), to: doc.length, insert: "Intro.md" } }).state);
  assert.equal(before.eq(after), false);
  assert.match(render(after), /data-wiki-target="Intro\.md"/);
});

test("list updates retain the loaded body and its revision across multiple refreshes", () => {
  const first = { id: "id", title: "Old", folderId: null, position: 0, revision: 1 };
  const second = { ...first, title: "New", revision: 2 };
  const [stale] = mergeDocumentList([{ ...first, body: "" }], [second]);
  assert.deepEqual(stale, { ...second, body: "", bodyRevision: 1, bodyTitle: "Old" });
  assert.deepEqual(loadedDocument(stale), { ...first, body: "" });
  assert.equal(needsDocumentBody(stale), true);
  assert.equal(matchesLoadedDocument({ title: "Old ", body: "" }, stale), true);
  assert.equal(matchesLoadedDocument({ title: "New", body: "" }, stale), false);
  const notice = renderToStaticMarkup(createElement(DocumentSyncError, { error: "同期失敗", retry() {} }));
  assert.match(notice, /role="alert".*同期失敗.*<button.*再試行/);
  assert.equal(needsDocumentBody({ ...stale, bodyRevision: 2 }), false);
  assert.deepEqual(mergeDocumentList([stale], [{ ...second, revision: 3 }]), [{ ...stale, revision: 3 }]);
});

test("callout previews remove the marker and omit an empty body", () => {
  const render = (body) => renderToStaticMarkup(createElement(MarkdownPreview, { body, onOpenWiki: () => true }));
  const empty = render("> [!note]- Custom title");
  assert.match(empty, /<details[^>]*><summary[^>]*>Custom title<\/summary>\s*<\/details>/);
  const filled = render("> [!note]\n> See [agenda](folder/議事録.md#見出し)");
  assert.match(filled, /<aside[^>]*>.*<strong[^>]*>NOTE<\/strong>/s);
  assert.match(filled, /<button type="button"[^>]*>agenda<\/button>/);
  assert.doesNotMatch(filled, /\[!note\]/i);
  const hardBreak = render("> [!note] タイトル  \n> 本文  \n> 続き");
  assert.match(hardBreak, /タイトル<\/strong>\s*<p>本文<br\/>\s*続き<\/p>/);
});

test("read-only previews render document links as text and retain external links", () => {
  const body = "[議事録](議事録.md) [Site](https://example.com/)";
  const html = renderToStaticMarkup(createElement(MarkdownPreview, { body }));
  assert.match(html, /<span[^>]*>議事録<\/span>/);
  assert.match(html, /<a href="https:\/\/example.com\/"[^>]*>Site<\/a>/);
});

test("embedded previews retain Wiki navigation and select exact titles", () => {
  const current = { id: "source", title: "Source", body: "![[会議.md]]" };
  const exact = { id: "exact", title: "会議.md", body: "[[#見出し|Jump]] and [[議事録]]" };
  const plain = { id: "plain", title: "会議", body: "Plain title" };
  assert.deepEqual(resolveEmbed("会議", current, [exact]), { title: exact.title, body: exact.body });
  assert.deepEqual(resolveEmbed("会議", current, [exact, plain]), { title: plain.title, body: plain.body });
  assert.equal(resolveEmbed("会議.md", current, [{ ...exact, body: undefined }, plain]), undefined);
  const targets = [];
  const props = {
    body: current.body, embedContext: { ...current, documents: [exact, plain] },
    onOpenWiki: (target) => { targets.push(target); return true; },
  };
  const preview = renderToStaticMarkup(createElement(MarkdownPreview, props));
  assert.match(preview, /<figcaption[^>]*>会議\.md<\/figcaption>/);
  assert.match(preview, /<button[^>]*>Jump<\/button> and <button[^>]*>議事録<\/button>/);

  const outerMarkdown = MarkdownPreview(props).props.children[1];
  const figure = outerMarkdown.props.components.p({
    node: { properties: {}, children: [{
      type: "element", tagName: "a", properties: { href: "artisync-embed:" + encodeURIComponent(exact.title) },
    }] },
  });
  const innerPreview = figure.props.children[1];
  const innerMarkdown = innerPreview.type(innerPreview.props).props.children[1];
  const link = innerMarkdown.props.components.a({
    href: "artisync-wiki:" + encodeURIComponent("#見出し"), children: "Jump",
  });
  link.props.onClick();
  assert.deepEqual(targets, ["会議.md#見出し"]);
});

test("reading jumps land on the block at the source position", () => {
  const body = [
    "---", "tags: a", "---", "", "%%memo%%", "## 概要", "first", "", "![[Other]]", "", "## 概要", "second", "",
    "## **重要** な [[点]]", "", "> quote", "> ### 引用の中", "", "段落 ^para", "", "| a |", "| - |", "| b |", "", "^table", "",
    "```js", "# code", "```", "", "Setext", "===",
  ].join("\n");
  const other = { id: "other", title: "Other", body: "## 概要\n\nembedded" };
  for (const source of [body, body.replaceAll("\n", "\r\n")]) {
    const html = renderToStaticMarkup(createElement(MarkdownPreview, {
      body: source, sourceLines: true, embedContext: { id: "a", title: "A", documents: [other] },
    }));
    const blocks = [...html.matchAll(/<(\w+)[^>]*? data-source-line="(\d+)"[^>]*>/g)];
    const land = (position) => {
      const line = previewLineAt(source, position);
      const index = blocks.findIndex(([, , value]) => Number(value) >= line);
      const [, tag] = blocks[index];
      const text = html.slice(blocks[index].index, blocks[index + 1]?.index).replace(/<[^>]*>/g, "").trim();
      return `${tag}:${text}`;
    };
    const first = source.indexOf("## 概要");
    assert.equal(land(first), "h2:概要");
    const headings = blocks.filter(([, tag]) => tag === "h2").map(([, , line]) => Number(line));
    assert.equal(headings.length, 3);
    assert.equal(previewLineAt(source, first), headings[0]);
    assert.equal(previewLineAt(source, source.indexOf("## 概要", first + 1)), headings[1]);
    assert.match(land(source.indexOf("![[Other]]")), /^figure:Other/);
    assert.equal(land(source.indexOf("## **重要**")), "h2:重要 な 点");
    assert.equal(land(source.indexOf("### 引用")), "h3:引用の中");
    assert.match(land(source.indexOf("Setext")), /^h1:Setext/);
  }
  const html = renderToStaticMarkup(createElement(MarkdownPreview, {
    body, sourceLines: true, embedContext: { id: "a", title: "A", documents: [other] },
  }));
  for (const [anchor, tag] of [["^para", "p"], ["^table", "div"]]) {
    const line = previewLineAt(body, findMarkdownAnchor(body, anchor).from);
    const target = [...html.matchAll(/<(\w+)[^>]*? data-source-line="(\d+)"/g)].find(([, , value]) => Number(value) >= line);
    assert.equal(target[1], tag);
  }
  assert.doesNotMatch(renderToStaticMarkup(createElement(MarkdownPreview, { body })), /data-source-line/);
});

test("backlinks use exact and fallback matching across the same title set", () => {
  const exact = { id: "exact", title: "会議.md" };
  const plain = { id: "plain", title: "会議" };
  const exactLink = { id: "one", title: "Exact reference", body: "[会議](会議.md)" };
  const plainLink = { id: "two", title: "Plain reference", body: "[[会議]]" };
  const render = (entries) => renderToStaticMarkup(createElement(DocumentBacklinks, { current: exact, entries }));
  assert.match(render([exact, exactLink, plainLink]), /Exact reference.*Plain reference/s);
  assert.doesNotMatch(render([exact, plain, exactLink, plainLink]), /Plain reference/);
});

test("recovery rebases a stale draft and retries only attempts for the current revision", () => {
  const draft = { title: "Draft", body: "Local body", revision: 2 };
  const attempt = { title: draft.title, body: draft.body, baseRevision: 2, requestId: "attempt" };
  const record = { draft, attempt };
  assert.deepEqual(restoreDocumentDraft(record, 3), { draft: { ...draft, revision: 3 }, attempt: undefined });
  assert.deepEqual(restoreDocumentDraft(record, 2), { draft, attempt });
  assert.deepEqual(restoreDocumentDraft(record, undefined), { draft, attempt: undefined });
});

function mockDraftStorage(context) {
  const values = new Map();
  const storage = {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const window = new EventTarget();
  for (const [key, value] of Object.entries({ localStorage: storage, window })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    context.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  return { storage, values, window };
}

test("every remaining draft can be read and discarded before signing out", (context) => {
  const { values } = mockDraftStorage(context);
  const owner = "leaving";
  const prefix = documentDraftStoragePrefix(owner);
  const store = (suffix, body, changedAt, path) => writeDocumentDraft(prefix + suffix,
    JSON.stringify({ draft: { title: `Title ${body}`, body, revision: 1 }, changedAt, path }));
  store("old/one", "older", 1, "/w/gone/p/a/documents");
  store("new/one", "newer", 2, "https://example.com/");
  writeDocumentDraft(prefix + "broken/one", "{");
  writeDocumentDraft(documentDraftStoragePrefix("someone") + "other/one", "{}");

  const review = listDocumentDrafts(owner);
  assert.deepEqual(review.drafts.map(({ body, path }) => [body, path]),
    [["newer", undefined], ["older", "/w/gone/p/a/documents?document=old"]]);
  assert.equal(review.unreadable, 1);
  const html = renderToStaticMarkup(createElement(SignOutDrafts, { review, disabled: false, onChange() {}, onDiscardAll() {} }));
  assert.match(html, /<pre[^>]*>newer<\/pre>.*<pre[^>]*>older<\/pre>/s);
  assert.match(html, /内容を読めない下書きが 1 件/);
  assert.equal(html.match(/文書を開く/g).length, 1);

  // 確認したあとに別のタブで書き足された下書きは消さない。
  store("new/one", "newest", 3);
  assert.equal(discardStoredDraft(review.drafts[0]), false);
  assert.equal(discardStoredDraft(review.drafts[1]), true);
  assert.deepEqual(listDocumentDrafts(owner).drafts.map(({ body }) => body), ["newest"]);
  assert.equal(values.size, 3);
});

test("sign-out discards memory drafts when localStorage access raises SecurityError", (context) => {
  const { storage } = mockDraftStorage(context);
  const denied = () => { throw new DOMException("Access denied", "SecurityError"); };
  context.mock.getter(storage, "length", denied);
  context.mock.method(storage, "setItem", denied);
  const remove = context.mock.method(storage, "removeItem", denied);
  const owner = "unavailable";
  const key = documentDraftStoragePrefix(owner) + "document/session";
  assert.equal(writeDocumentDraft(key, "draft"), false);
  assert.equal(readDocumentDraft(key), "draft");
  assert.equal(discardDocumentDraftsAfterSignOut(owner), "unavailable");
  assert.deepEqual(documentDraftKeys(owner, true), []);
  assert.equal(remove.mock.callCount(), 0);
});

test("sign-out cannot confirm deletion when storage becomes unreadable after writing", (context) => {
  const { storage, values } = mockDraftStorage(context);
  const key = documentDraftStoragePrefix("blocked") + "file/session";
  assert.equal(writeDocumentDraft(key, "draft"), true);
  context.mock.getter(storage, "length", () => { throw new DOMException("Denied", "SecurityError"); });
  assert.equal(discardDocumentDraftsAfterSignOut("blocked"), "unavailable");
  assert.equal(values.get(key), "draft");
});

test("deletion purges every session of one document from storage and memory", (context) => {
  const { storage, values } = mockDraftStorage(context);
  const owner = "purge";
  const prefix = documentDraftStoragePrefix(owner);
  const keys = ["file/one", "file/two", "file/memory", "file-copy/one"].map((suffix) => prefix + suffix);
  for (const key of [keys[0], keys[1], keys[3]]) writeDocumentDraft(key, "saved draft");
  context.mock.method(storage, "setItem", () => { throw new DOMException("Quota", "QuotaExceededError"); });
  assert.equal(writeDocumentDraft(keys[2], "memory draft"), false);
  purgeDocumentDrafts(owner, "file");
  assert.deepEqual([...values.keys()], [keys[3]]);
  assert.deepEqual(documentDraftKeys(owner), [keys[3]]);
});

test("sign-out reports failure to remove a persistent draft", (context) => {
  const { storage } = mockDraftStorage(context);
  const owner = "readable";
  writeDocumentDraft(documentDraftStoragePrefix(owner) + "file/session", "persistent");
  context.mock.method(storage, "removeItem", () => { throw new DOMException("Access denied", "SecurityError"); });
  assert.throws(() => discardDocumentDraftsAfterSignOut(owner), /Could not discard/);
});

test("arrow jumps into rendered lines preserve the logical column and goal column", () => {
  const doc = "long line\nxy\nlong line\nlast line";
  for (const [start, end, direction, extend] of [[5, 12, 1, false], [17, 12, -1, true]]) {
    const state = EditorState.create({ doc, selection: EditorSelection.create([EditorSelection.cursor(start, 0, undefined, 44)]) });
    let selection;
    const view = { state, moveVertically: () => EditorSelection.cursor(direction === 1 ? 23 : 0, 0, undefined, 99),
      dispatch: (transaction) => { selection = state.update(transaction).state.selection.main; } };
    assert.equal(moveToSkippedLine(view, direction, extend), true);
    assert.equal(selection.head, end);
    assert.equal(selection.anchor, extend ? start : end);
    assert.equal(selection.goalColumn, 44);
  }
});

test("active task markers stay editable and active block styles remain visible", () => {
  const doc = "- [x] Done\n\n> [!note]\n> Text\n\n```\ncode\n```";
  const state = EditorState.create({
    doc,
    selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(doc.indexOf("> Text")), EditorSelection.cursor(doc.indexOf("code"))]),
    extensions: [EditorState.allowMultipleSelections.of(true), markdown({ base: markdownLanguage, extensions: markdownExtensions }), markdownDecorations],
  });
  assert.ok(syntaxTree(state).length);
  const view = { state, visibleRanges: [{ from: 0, to: doc.length }], viewport: { from: 0, to: doc.length }, hasFocus: true };
  const plugin = markdownDecorations.create(view);
  view.plugin = () => plugin;
  const classes = [];
  plugin.decorations.between(0, doc.length, (_from, _to, decoration) => { classes.push(decoration.spec.class); });
  for (const name of ["md-task-completed", "md-callout", "md-quote", "md-code-block"]) assert.ok(classes.includes(name));
  const atomic = state.facet(EditorView.atomicRanges)[0](view);
  const ranges = [];
  atomic.between(0, doc.length, (from, to) => { ranges.push([from, to]); });
  assert.ok(ranges.every(([from, to]) => from >= doc.indexOf("> [!note]") && from < to));
  assert.ok(ranges.length > 0);
});

test("typewriter scrolling defers layout reads to requestMeasure and uses cursor side", () => {
  const state = EditorState.create({ doc: "wrapped text", extensions: [typewriterScrolling()] });
  const container = {
    scrollTop: 200, scrollHeight: 1000,
    getBoundingClientRect: () => ({ top: 0, height: 500 }),
  };
  const dom = { parentElement: container, ownerDocument: { defaultView: { getComputedStyle: () => ({ overflowY: "auto" }) } } };
  const coordsCalls = [];
  let updating = true;
  let request;
  const view = {
    state, dom,
    viewport: { from: 0, to: 12 },
    coordsAtPos(pos, side) {
      if (updating) throw new Error("Reading the editor layout isn't allowed during an update");
      coordsCalls.push([pos, side]);
      return { top: 320, bottom: 340 };
    },
    requestMeasure: (measure) => { request = measure; },
  };
  const [scroll] = state.facet(EditorView.scrollHandler);
  assert.equal(scroll(view, EditorSelection.cursor(7, -1)), true);
  assert.deepEqual(coordsCalls, []);
  updating = false;
  request.write(request.read());
  assert.deepEqual(coordsCalls, [[7, -1]]);
  assert.equal(container.scrollTop, 240);

  updating = true;
  view.viewport = { from: 0, to: 4 };
  assert.equal(scroll(view, EditorSelection.cursor(7, -1)), false);
});

test("a pointer selection suppresses one scroll and does not suppress a same-position jump", () => {
  const state = EditorState.create({ doc: "hello", extensions: [typewriterScrolling()] });
  const [update] = state.facet(EditorView.updateListener);
  const [scroll] = state.facet(EditorView.scrollHandler);
  const range = state.selection.main;
  let measurements = 0;
  const view = {
    state, dom: { ownerDocument: { defaultView: null } },
    viewport: { from: 0, to: 5 },
    coordsAtPos: () => { throw new Error("Reading the editor layout isn't allowed during an update"); },
    requestMeasure: () => { measurements++; },
  };
  const click = state.update({ selection: state.selection, userEvent: "select.pointer" });
  const jump = state.update({ scrollIntoView: true });
  update({ selectionSet: true, docChanged: false, transactions: [click] });
  assert.equal(scroll(view, range), false);
  assert.equal(measurements, 0);
  assert.equal(scroll(view, range), true);
  assert.equal(measurements, 1);
  update({ selectionSet: true, docChanged: false, transactions: [click] });
  update({ selectionSet: false, docChanged: false, transactions: [jump] });
  assert.equal(scroll(view, range), true);
  assert.equal(measurements, 2);
});

test("typewriter scroll keeps the cursor slightly below center and stops at the top title", () => {
  assert.ok(typewriterScrollRatio > 0.5 && typewriterScrollRatio < 0.65);
  const targetY = 100 + 500 * typewriterScrollRatio;
  assert.equal(typewriterScrollTop({
    scrollTop: 300,
    containerTop: 100,
    containerHeight: 500,
    scrollHeight: 2000,
    cursorTop: targetY + 40,
    cursorBottom: targetY + 60,
  }), 350);
  assert.equal(typewriterScrollTop({
    scrollTop: 30,
    containerTop: 100,
    containerHeight: 500,
    scrollHeight: 2000,
    cursorTop: 160,
    cursorBottom: 180,
  }), 0);
  assert.equal(typewriterScrollTop({
    scrollTop: 1480,
    containerTop: 100,
    containerHeight: 500,
    scrollHeight: 2000,
    cursorTop: targetY + 80,
    cursorBottom: targetY + 100,
  }), 1500);
});
