import assert from "node:assert/strict";
import { test } from "node:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { ChangeSet, EditorState } from "@codemirror/state";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();
const { calculateDocumentMove } = await import("../src/server/domain/documents/documents.ts");
const { markdownTextChange, rebaseMarkdownTextChange } = await import("../src/features/documents/markdown/markdown-text-change.ts");
const { updateMarkdownProperty } = await import("../src/features/documents/markdown/markdown-property.ts");
const { sanitizeMarkdownUrl } = await import("../src/features/documents/markdown/markdown-url.ts");
const { documentOutgoingLinks, markdownLinkToWikiTarget, matchWikiDocuments, markdownExtensions, splitWikiLabel, withPreviewWikiLinks, unlinkedMentionFinder, wikiEmbedTitles, wikiLinkTargets } = await import("../src/features/documents/markdown/markdown-extensions.ts");
const { editMarkdownTableAt, markdownTableCellChange, readMarkdownTable } = await import("../src/features/documents/markdown/table/markdown-table.ts");
hooks.deregister();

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

test("wiki target extraction retains Markdown extensions and omits headings and labels", () => {
  const body = "[[Note.md#Heading|Label]]\n\n![[Other.MD]]\n\n\x60[[Code.md]]\x60";
  assert.deepEqual([...wikiLinkTargets(body)], ["note.md", "other.md"]);
  assert.deepEqual([...wikiEmbedTitles(body)], ["other.md"]);
});

test("relative Markdown links contribute document backlink targets", () => {
  const body = "[リンク](別文書.md) [section](folder/会議.md#見出し) [self](#見出し) [web](https://example.com/web.md)";
  assert.deepEqual([...wikiLinkTargets(body)], ["別文書.md", "会議.md"]);
});

test("unterminated inline math with repeated commands parses promptly", () => {
  const parser = markdown({ base: markdownLanguage, extensions: markdownExtensions }).language.parser;
  const start = performance.now();
  const tree = parser.parse("$" + "\\a".repeat(64));
  assert.ok(performance.now() - start < 1000);
  assert.doesNotMatch(tree.toString(), /InlineMath/);
  assert.match(parser.parse("$\\\\$").toString(), /InlineMath/);
});

test("wiki preview labels escape math and autolink openers", () => {
  assert.equal(withPreviewWikiLinks("[[Note|$100 <https://example.test>]]"),
    "[\\$100 \\<https://example.test>](artisync-wiki:Note)");
});

test("table navigation skips rows without cells in either direction", () => {
  const doc = "| A | B |\n| --- | --- |\n|\n| C | D |";
  const state = EditorState.create({
    doc, extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions })],
  });
  const table = readMarkdownTable(state, ensureSyntaxTree(state, doc.length, 5000).topNode.firstChild);
  assert.deepEqual(table.rows[1], []);
  assert.equal(editMarkdownTableAt(table, 0, 1, "next").selection.anchor, doc.indexOf("C"));
  assert.equal(editMarkdownTableAt(table, 2, 0, "previous").selection.anchor, doc.indexOf("B"));
});

test("Wiki aliases use the first pipe and keep remaining pipes in the label", () => {
  const source = "[[Doc|A|B]]";
  const parser = markdown({ base: markdownLanguage, extensions: markdownExtensions }).language.parser;
  const link = parser.parse(source).topNode.firstChild.getChild("WikiLink");
  const mark = link.firstChild;
  assert.equal(source.slice(mark.to, link.lastChild.from), "A|B");
  assert.deepEqual(splitWikiLabel(source.slice(2, -2)), { target: "Doc", alias: "A|B" });
  assert.deepEqual([...documentOutgoingLinks(source).wiki], [["Doc", "A|B"]]);
});

test("link extraction handles angle-bracket destinations and skips YAML front matter", () => {
  const source = [
    "---", "wiki: '[[Hidden]]'", "embed: '![[Hidden Embed]]'",
    "link: '[hidden](<Hidden.md>) <https://hidden.example>'", "---", "",
    "[Note](<My Note.md>) [Site](<https://example.com>) <https://example.org> ![[Visible Embed]]",
  ].join("\r\n");
  assert.deepEqual([...wikiLinkTargets(source)], ["my note.md", "visible embed"]);
  assert.deepEqual([...wikiEmbedTitles(source)], ["visible embed"]);
  const { wiki, external } = documentOutgoingLinks(source);
  assert.deepEqual([...wiki.keys()], ["My Note.md", "Visible Embed"]);
  assert.deepEqual([...external], ["https://example.com", "https://example.org"]);
});

test("indented lines inside display math do not shift subsequent equations", () => {
  const body = "$$ a = Note \n\n    b = 1 \n$$\n\n会議の本文\n\n$$ c = Docs $$";
  const find = unlinkedMentionFinder(body);
  assert.equal(find("Note"), undefined);
  assert.equal(find("Docs"), undefined);
  assert.equal(find("会議").from, body.indexOf("会議"));
});

test("mentions skip inline and quoted equations, URLs and highlighted markup", () => {
  for (const source of [
    "公式は $$Note+1$$ です", "> $$\n> Note + 1\n> $$", "> > $$\n> > Note\n> > $$",
    "http://localhost:3000/Docs", "https://example.com?q=Docs",
    "==https://example.com/Docs==", "==[[Docs]]==", "==$Docs$==",
  ]) {
    const find = unlinkedMentionFinder(source);
    assert.equal(find("Note"), undefined, source);
    assert.equal(find("Docs"), undefined, source);
  }
  const body = "---\ntitle: Docs\n---\n==https://example.com/Docs==Note ==[[Docs]]== ==Docs==";
  const find = unlinkedMentionFinder(body);
  assert.equal(find("Note").from, body.indexOf("Note"));
  assert.equal(find("Docs").from, body.lastIndexOf("Docs"));
});

test("mention URL boundaries preserve balanced parentheses and query delimiters", () => {
  for (const url of [
    "http://localhost/path_(Alpha)", "http://localhost/?x=abc==&y=Alpha",
    "https://localhost/abc?x=(Alpha)&q=1", "(http://localhost/Alpha)",
  ]) assert.equal(unlinkedMentionFinder(url)("Alpha"), undefined, url);
  assert.ok(unlinkedMentionFinder("(http://localhost/Alpha)Note")("Note"));
  assert.ok(unlinkedMentionFinder("==    Target ==")("Target"));
  assert.deepEqual(unlinkedMentionFinder("\\\\Target")("Target"), { from: 2, to: 8 });
  assert.deepEqual(unlinkedMentionFinder("\\ababa")("aba"), { from: 3, to: 6 });
});

test("URL and unmatched inline dollars cannot swallow the next equation", () => {
  for (const prefix of [
    "https://example.test/$$/foo", "[link](https://example.test/$$)",
    "[ref]: https://example.test/$$", "価格は $$ です",
  ]) {
    const find = unlinkedMentionFinder(prefix + "\n\nordinary\n\n$$\nDocs\n$$");
    assert.ok(find("ordinary"), prefix);
    assert.equal(find("Docs"), undefined, prefix);
  }
});

test("escaped, commented and inline code delimiters do not open display math", () => {
  for (const prefix of ["\\$$", "%% $$ %%", "`$$`"]) {
    const find = unlinkedMentionFinder(prefix + "\nordinary\n$$\nexample\n$$");
    assert.ok(find("ordinary"), prefix);
    assert.equal(find("example"), undefined, prefix);
  }
});

test("unlinked mentions exclude reference labels and destinations", () => {
  const find = unlinkedMentionFinder("[参考][note]\n\n[note]: Note.md");
  assert.equal(find("note"), undefined);
  assert.equal(find("Note"), undefined);
});

test("unlinked mentions skip bare URLs, inline math and display math with either line ending", () => {
  for (const eol of ["\n", "\r\n"]) {
    const body = [
      "---", "title: example", "---", "https://example.com/Docs", "$example + 1$",
      "$$", "example + 2", "$$", "$$example + 2$$", "", "ordinary example",
    ].join(eol);
    const find = unlinkedMentionFinder(body);
    assert.deepEqual(find("example"), { from: body.lastIndexOf("example"), to: body.length });
    assert.equal(find("Docs"), undefined);
  }
});

test("display math containing URLs or inline markup excludes the entire equation from mentions", () => {
  for (const expression of [
    "\\href{https://example.test}{example}",
    "https://example.test + example",
    "[link](https://example.test) + example",
    "`code` + example",
    "%% comment %% + example",
  ]) {
    const body = ["$$", expression, "$$"].join("\n");
    assert.equal(unlinkedMentionFinder(body)("example"), undefined, expression);
  }
});

test("a math delimiter inside fenced code cannot swallow the next display equation", () => {
  const body = ["~~~", "$$", "~~~", "ordinary", "$$", "example", "$$"].join("\n");
  const find = unlinkedMentionFinder(body);
  assert.equal(find("example"), undefined);
  assert.ok(find("ordinary"));
});

test("unlinked mentions exclude CRLF front matter", () => {
  const body = "---\r\ntitle: 会議\r\nalias: MetadataOnly\r\n---\r\n\r\n会議";
  const find = unlinkedMentionFinder(body);
  assert.equal(find("MetadataOnly"), undefined);
  assert.deepEqual(find("会議"), { from: body.lastIndexOf("会議"), to: body.length });
});

test("editing a YAML property preserves the trailing blank lines of a keep block scalar", () => {
  const source = "status: draft\nnotes: |+\n  line\n\n\n";
  const properties = updateMarkdownProperty(source, "status", "published");
  // The editor adds the newline before the closing front matter delimiter.
  assert.equal(`${properties}\n`, source.replace("draft", "published"));
});

test("relative Markdown links and anchors share outgoing Wiki targets", () => {
  const examples = [
    ["議事録.md", "議事録.md"],
    ["folder/議事録.md#見出し", "議事録.md#見出し"],
    ["%E8%AD%B0%E4%BA%8B%E9%8C%B2.md", "議事録.md"],
    ["#%E8%A6%8B%E5%87%BA%E3%81%97", "#見出し"],
  ];
  for (const [href, target] of examples) {
    assert.equal(markdownLinkToWikiTarget(href), target);
    assert.deepEqual([...documentOutgoingLinks(`[link](${href})`).wiki.keys()], [target]);
  }
  assert.equal(markdownLinkToWikiTarget("https://host/議事録.md"), undefined);
  assert.equal(markdownLinkToWikiTarget("%FF.md"), undefined);
});

test("Wiki targets prefer exact titles before matching without the extension", () => {
  const markdown = { title: "会議.md" };
  const plain = { title: "会議" };
  for (const target of wikiLinkTargets("[[会議.md]] [[会議]] ![[会議.md]]")) {
    assert.deepEqual(matchWikiDocuments([markdown], target), [markdown]);
  }
  assert.deepEqual(matchWikiDocuments([plain, markdown], " 会議.MD "), [markdown]);
  assert.deepEqual(matchWikiDocuments([plain, markdown], "会議"), [plain]);
  assert.deepEqual(matchWikiDocuments([plain], "会議.md"), [plain]);
});

test("typing a trailing backslash into a blank cell preserves both columns during continued editing", () => {
  let state = EditorState.create({
    doc: "| First | Second |\n| --- | --- |\n| | B |",
    extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions })],
  });
  const rows = () => readMarkdownTable(state, syntaxTree(state).topNode.firstChild).rows;
  let { from, to } = rows()[1][0];
  for (const value of ["C:", "C:\\", "", "D:\\"]) {
    const change = markdownTableCellChange(state, from, to, value);
    state = state.update({ changes: change }).state;
    from = change.contentFrom;
    to = from + value.length;
    assert.deepEqual(rows()[1].map((cell) => cell.text), [value, "B"]);
  }
  assert.match(state.doc.toString(), /\| D:\\ \| B \|$/);
});

test("documents move between folders and the project root", () => {
  const folders = [{ id: "folder", name: "Folder", parentId: null, position: 0 }];
  const entries = [{ id: "file", parentId: "folder", position: 0 }, { id: "root", parentId: null, position: 0 }];
  assert.deepEqual(calculateDocumentMove(folders, entries, "entries", "file", { parentId: null })?.positions,
    [{ id: "root", parentId: null, position: -2 }, { id: "file", parentId: null, position: -1 }]);
  assert.equal(calculateDocumentMove(folders, entries, "entries", "file", { parentId: "other-project" }), null);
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
    extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions })],
  });
  const tree = ensureSyntaxTree(state, state.doc.length, 5000);
  assert.ok(tree);
  const node = tree.topNode.childAfter(prefix.length);
  assert.equal(node?.from, prefix.length);
  const table = readMarkdownTable(state, node);
  assert.ok(table);
  const change = editMarkdownTableAt(table, 1, 0, "add-row");
  assert.ok(change);
  const updated = state.update(change).state.doc.toString();
  assert.ok(updated.startsWith(prefix));
  assert.equal(updated.split("\n").filter((line) => line.startsWith("|")).length, 4);
});

test("reference links resolve to the first definition for backlinks and outgoing links", () => {
  const body = [
    "---", "[note]: Hidden.md", "---", "",
    "[参照][NOTE] [collapsed][] [shortcut] [ref][Two   Words] [site] [missing] [empty]()", "",
    "[note]: <Linked%20note.md>", "[NOTE]: Ignored.md", "[collapsed]: Collapsed.md",
    "[shortcut]: Shortcut.md", "[ two words ]: Heading.md#target-heading",
    "[site]: https://example.com", "[empty]: Empty.md",
  ].join("\n");
  assert.deepEqual([...wikiLinkTargets(body)], ["linked note.md", "collapsed.md", "shortcut.md", "heading.md"]);
  assert.deepEqual(documentOutgoingLinks(body), {
    wiki: new Map(["Linked note.md", "Collapsed.md", "Shortcut.md", "Heading.md#target-heading"].map((url) => [url, url])),
    external: new Set(["https://example.com"]),
  });
});

test("an unclosed code fence in front matter does not hide unlinked mentions", () => {
  const body = "---\r\nsummary: |\r\n  \x60\x60\x60\r\n  Note\r\n---\r\n\r\n[[Note]] then Note.";
  const from = body.lastIndexOf("Note");
  assert.deepEqual(unlinkedMentionFinder(body)("Note"), { from, to: from + 4 });
});
