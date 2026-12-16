import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();
const css = registerHooks({
  resolve(specifier, context, next) {
    return specifier.endsWith(".css")
      ? { url: "data:text/javascript,export%20default%20{}", shortCircuit: true }
      : next(specifier, context);
  },
});
const { Workspace } = await import("../src/features/ideas/components/workspace.tsx");
const { expandDestination } = await import("../src/features/ideas/files.ts");
const { createSaveQueue } = await import("../src/features/ideas/save-queue.ts");
const { cardHeight, nextPosition } = await import("../src/features/ideas/placement.ts");
css.deregister();
hooks.deregister();

test("作成先と祖先だけを展開し、直下への作成時は折りたたみを維持する", () => {
  const files = [
    { id: "a", parent: null }, { id: "b", parent: "a" }, { id: "c", parent: "b" },
    { id: "sibling", parent: "a" }, { id: "other", parent: null },
  ];
  const collapsed = files.map(f => f.id);
  assert.deepEqual(expandDestination(files, collapsed, "c"), ["sibling", "other"]);
  assert.equal(expandDestination(files, collapsed, null), collapsed);
});

test("閲覧専用では一覧とズームを残し、編集ボタンとクイック入力を隠す", () => {
  const node = { id: "n", title: "通知案", body: "", category: "", group: null, x: 0, y: 0 };
  const board = { id: "b", name: "通知", parent: null, kind: "board", nodes: [node], edges: [], groups: [] };
  const props = { project: { id: "p", files: [board], revision: 0 }, initial: "b", workspaceSlug: "personal" };
  const view = renderToStaticMarkup(createElement(Workspace, { ...props, canEdit: false }));
  const editor = renderToStaticMarkup(createElement(Workspace, props));
  assert.match(view, /data-readonly="true"/);
  assert.match(editor, /data-readonly="false"/);
  for (const side of ["top", "bottom", "left", "right"]) {
    assert.ok(view.includes('data-handleid="' + side + '"'), side);
  }
  for (const text of ["閲覧のみ", "通知", "全体表示", "すべての分類"]) assert.ok(view.includes(text));
  for (const text of ["＋ ボード", "＋ フォルダ", "＋ アイデア", "グループ化", "アイデアを入力", "⋮⋮"]) {
    assert.ok(!view.includes(text));
    assert.ok(editor.includes(text));
  }
});

test("実測した高さで長いタイトルとの重なりを避ける", () => {
  const card = { title: "試験", measuredHeight: 130, x: 0, y: 0 };
  assert.equal(cardHeight(card), 130);
  const result = nextPosition([card], { x: 0, y: 0 }, { x: 216, y: 320 });
  assert.equal(result.point.y, 216);
});

test("連続移動は最新の一件だけ保存し、409後は明示保存でも再送しない", async () => {
  const requests = [];
  const states = [];
  const q = createSaveQueue(3, async input => {
    requests.push(input);
    return new Response(null, { status: 409 });
  }, s => states.push(s));
  q.enqueue([1], true);
  q.enqueue([2], true);
  assert.equal(requests.length, 0);
  await q.flush();
  assert.equal(states.at(-1), "conflict");
  q.enqueue([3]);
  await q.flush();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].files, [2]);
  assert.ok(q.hasChanges());
});

test("通信失敗後は同じ操作を再送し、次の内容は新しい版で送る", async () => {
  const requests = [];
  const q = createSaveQueue(3, async input => {
    requests.push(input);
    if (requests.length === 1) throw new Error("offline");
    return new Response();
  }, () => {});
  q.enqueue([1], true);
  await q.flush();
  q.enqueue([2], true);
  await q.flush();
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[2].revision, 4);
  assert.deepEqual(requests[2].files, [2]);
  assert.ok(!q.hasChanges());
});
