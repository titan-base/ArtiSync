import assert from "node:assert/strict";
import { test } from "node:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { ChangeSet, EditorState } from "@codemirror/state";
import { calculateDocumentMove } from "../src/server/domain/documents/documents.ts";
import { markdownTextChange, rebaseMarkdownTextChange } from "../src/features/documents/markdown/markdown-text-change.ts";
import { updateMarkdownProperty } from "../src/features/documents/markdown/markdown-property.ts";
import { sanitizeMarkdownUrl } from "../src/features/documents/markdown/markdown-url.ts";
import { obsidianMarkdown, wikiEmbedTitles, wikiLinkTargets } from "../src/features/documents/markdown/obsidian-markdown.ts";
import { editMarkdownTableAt, readMarkdownTable } from "../src/features/documents/markdown/table/markdown-table.ts";

test("Markdown links allow web URLs, relative paths, anchors, and encoded wiki targets", () => {
  for (const url of ["https://example.com/", "HTTP://example.com/", "../notes.md", "/documents?a=1", "#heading",
    "artisync-wiki:Note%20A", "artisync-embed:Note%23Heading"]) {
    assert.equal(sanitizeMarkdownUrl(url), url);
  }
});

test("Markdown links reject control characters and URLs outside the allowlist", () => {
  for (const url of [String.fromCharCode(1) + "/documents", "/doc" + String.fromCharCode(127), "//example.com",
    "/\\example.com", "mailto:reader@example.com", "artisync-wiki:%FF"]) {
    assert.equal(sanitizeMarkdownUrl(url), "");
  }
});

test("Markdown links reject blocked schemes with or without prefix control characters", () => {
  assert.equal(sanitizeMarkdownUrl("\u0001javascript:void(0)"), "");
  assert.equal(sanitizeMarkdownUrl("javascript:void(0)"), "");
  assert.equal(sanitizeMarkdownUrl("data:text/html,<p>Example</p>"), "");
});

test("deleting the last Markdown property leaves an empty property block", () => {
  assert.equal(updateMarkdownProperty("priority: 1", "priority", undefined), "");
  assert.equal(updateMarkdownProperty("priority: 1\nstatus: open", "priority", undefined), "status: open");
});

test("wiki titles ignore Markdown extensions, headings, and labels", () => {
  const body = "[[Note.md#Heading|Label]]\n\n![[Other.MD]]\n\n\x60[[Code.md]]\x60";
  assert.deepEqual([...wikiLinkTargets(body)], ["note", "other"]);
  assert.deepEqual([...wikiEmbedTitles(body)], ["other"]);
});

test("documents cannot move out of their vault into the unfiled root", () => {
  const folders = [{ id: "vault", name: "Vault", parentId: null, position: 0 }];
  const entries = [{ id: "file", parentId: "vault", position: 0 }, { id: "legacy", parentId: null, position: 0 }];
  assert.equal(calculateDocumentMove(folders, entries, "entries", "file", { parentId: null }), null);
  assert.deepEqual(calculateDocumentMove(folders, entries, "entries", "legacy", { parentId: null })?.positions,
    [{ id: "legacy", parentId: null, position: -1 }]);
});

test("folder moves reject descendant destinations and existing ancestor cycles", () => {
  const folders = [
    { id: "folder", name: "Folder", parentId: "vault", position: 0 },
    { id: "child", name: "Child", parentId: "folder", position: 0 },
    { id: "a", name: "A", parentId: "b", position: 0 },
    { id: "b", name: "B", parentId: "a", position: 0 },
  ];
  for (const parentId of ["child", "a"]) {
    assert.equal(calculateDocumentMove(folders, folders, "folders", "folder", { parentId }), null);
  }
});

test("editor sync changes only the differing range", () => {
  const before = "---\npriority: 1\n---\n\n本文";
  const after = before.replace("1", "20");
  assert.deepEqual(markdownTextChange(before, after), { from: before.indexOf("1"), to: before.indexOf("1") + 1, insert: "20" });
  assert.deepEqual(markdownTextChange("本文", "追記\n本文"), { from: 0, to: 0, insert: "追記\n" });
  assert.equal(markdownTextChange(after, after), undefined);
});

test("the latest parent edit preserves composition changes made while synchronization waits", () => {
  const original = "---\npriority: 1\n---\n\n本文";
  const base = EditorState.create({ doc: original }).doc;
  const first = ChangeSet.of({ from: base.length, insert: "か" }, base.length);
  const second = ChangeSet.of({ from: base.length, to: base.length + 1, insert: "漢字" }, base.length + 1);
  const local = first.compose(second);
  const updated = rebaseMarkdownTextChange(base, original.replace("1", "30"), local);
  assert.ok(updated);
  assert.equal(updated.apply(local.apply(base)).toString(), original.replace("1", "30") + "漢字");
});

test("a table edit respects the current position after text is inserted before the table", () => {
  const prefix = "追加した段落\n\n";
  const state = EditorState.create({
    doc: prefix + "| Title | Value |\n| --- | --- |\n| A | B |",
    extensions: [markdown({ base: markdownLanguage, extensions: obsidianMarkdown })],
  });
  const node = syntaxTree(state).topNode.childAfter(prefix.length);
  assert.equal(node?.from, prefix.length);
  const table = readMarkdownTable(state, node);
  assert.ok(table);
  const change = editMarkdownTableAt(table, 1, 0, "add-row");
  assert.ok(change);
  const updated = state.update(change).state.doc.toString();
  assert.ok(updated.startsWith(prefix));
  assert.equal(updated.split("\n").filter((line) => line.startsWith("|")).length, 4);
});
