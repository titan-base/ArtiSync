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
const { Canvas } = await import("../src/features/ideas/components/canvas.tsx");
const { expandDestination } = await import("../src/features/ideas/files.ts");
const { createSaveQueue } = await import("../src/features/ideas/save-queue.ts");
const { cardHeight, nextPosition, revealCard } = await import("../src/features/ideas/placement.ts");
const { groupFrames, groupHierarchy, moveMembers, separateGroups } = await import("../src/features/ideas/groups.ts");
css.deregister();
hooks.deregister();

test("詳細を開いたとき、画面外に出る軸だけを余白込みで移動する", () => {
  const area = { width: 600, height: 320 };
  const view = { x: -20, y: 20, zoom: 1.5 };
  const card = { x: 100, y: 50, width: 216, height: 48 };
  assert.deepEqual(revealCard(view, card, area), view);
  assert.deepEqual(revealCard(view, { ...card, x: 500 }, area), { ...view, x: -490 });
  assert.deepEqual(revealCard(view, { ...card, y: 200 }, area), { ...view, y: -68 });
  assert.deepEqual(revealCard(view, { ...card, x: 0, y: -100 }, area), { ...view, x: 16, y: 166 });
  assert.ok(revealCard(view, card, { width: 220, height: 220 }).zoom < view.zoom);
  const low = { x: 900, y: 0, zoom: 0.25 };
  assert.equal(revealCard(low, card, area).zoom, low.zoom);
});

test("入れ子の枠は親から描画し、子の手前にカードを配置する", () => {
  const groups = [{ id: "child", name: "子", parent: "parent" }, { id: "parent", name: "親" }];
  const node = { id: "card", title: "案", body: "", category: "", x: 12, y: 22, group: "child" };
  const board = { id: "b", nodes: [node], groups, edges: [] };
  const html = renderToStaticMarkup(createElement(Canvas, { board, author: "本人" }));
  assert.deepEqual(groupHierarchy(groups).map(g => g.path), ["親", "親 / 子"]);
  const elements = [...html.matchAll(/<div [^>]*data-id="(parent|child|card)"[^>]*>/g)];
  assert.deepEqual(elements.map(m => m[1]), ["parent", "child", "card"]);
  const [parent, child, card] = elements.map(m => Number(m[0].match(/z-index:\s*(-?\d+)/)?.[1]));
  assert.ok(parent < child && child < 0 && card === 0);
});

test("循環した親参照があってもカード移動が終了する", () => {
  const node = { id: "n", group: "a", x: 0, y: 0 };
  const groups = [{ id: "a", parent: "b" }, { id: "b", parent: "a" }];
  const result = moveMembers({ groups, nodes: [node] }, new Map(), { n: { x: 7, y: 9 } });
  assert.deepEqual(result, [{ ...node, x: 7, y: 9 }]);
});

test("無関係なグループの重なりを便乗して保存しない", () => {
  const groups = ["a", "b", "c"].map(id => ({ id }));
  const nodes = groups.map(({ id }) => ({ id: "n" + id, group: id, x: id === "c" ? 800 : 0, y: 0 }));
  const board = { groups, nodes };
  assert.equal(separateGroups(board, cardHeight, new Set(["c"])), board);
});

test("送信中のデバウンス追加では応答まで保存中の表示を維持する", async () => {
  const states = [];
  const first = Promise.withResolvers();
  const q = createSaveQueue(0, input => input.revision === 0 ? first.promise : Promise.resolve(new Response()),
    state => states.push(state));
  q.enqueue([1], true);
  const inFlight = q.flush();
  q.enqueue([2], true);
  assert.deepEqual(states, ["waiting", "sending"]);
  first.resolve(new Response());
  await inFlight;
  assert.equal(states.at(-1), "waiting");
  await q.flush();
  assert.equal(states.at(-1), "idle");
});

test("重なる兄弟グループだけを離し、親枠と子カードの相対位置を保つ", () => {
  const board = {
    groups: [{ id: "a", parent: "p" }, { id: "b", parent: "p" }, { id: "p" }, { id: "c" }],
    nodes: [{ group: "a", x: 230, y: 0 }, { group: "a", x: 260, y: 80 },
      { group: "b", x: 0, y: 0 }, { group: "c", x: 530, y: 0 }],
  };
  const result = separateGroups(board, cardHeight, new Set(["a"]));
  // 子同士を離すと親が広がるため、親ごと左へ寄せて隣の c は動かさない。
  assert.deepEqual(result.nodes[3], board.nodes[3]);
  assert.ok(result.nodes[2].x < 0);
  assert.equal(result.nodes[1].x - result.nodes[0].x, 30);
  assert.equal(result.nodes[1].y - result.nodes[0].y, 80);
  const frames = groupFrames(result.groups, result.nodes, cardHeight);
  const [a, b, p, c] = ["a", "b", "p", "c"].map(id => frames.get(id));
  assert.ok(b.x + b.width + 16 <= a.x);
  assert.ok(p.x < b.x && p.x + p.width > a.x + a.width);
  assert.ok(p.x + p.width + 16 <= c.x);
  assert.equal(separateGroups(result, cardHeight), result);
});

test("作成先と祖先だけを展開し、直下への作成時は折りたたみを維持する", () => {
  const files = [
    { id: "a", parent: null }, { id: "b", parent: "a" }, { id: "c", parent: "b" },
    { id: "sibling", parent: "a" }, { id: "other", parent: null },
  ];
  const collapsed = files.map(f => f.id);
  assert.deepEqual(expandDestination(files, collapsed, "c"), ["sibling", "other"]);
  assert.equal(expandDestination(files, collapsed, null), collapsed);
});

test("詳細は未選択でも常設し、折りたたむと別のボードでも非表示を維持する", () => {
  const board = { id: "b", name: "企画", parent: null, kind: "board", nodes: [], edges: [], groups: [] };
  const props = { project: { id: "p", files: [board], revision: 0 }, workspaceSlug: "personal" };
  for (const initial of [undefined, board.id]) {
    const html = renderToStaticMarkup(createElement(Workspace, { ...props, initial }));
    assert.match(html, /id="idea-details"/);
    assert.match(html, /詳細をたたむ/);
    assert.match(html, /アイデアを選択してください/);
  }
  for (const id of ["b", "c"]) {
    const html = renderToStaticMarkup(createElement(Canvas, { board: { ...board, id }, detailsOpen: false }));
    assert.doesNotMatch(html, /id="idea-details"/);
    assert.match(html, /アイデアを入力して Enter/);
  }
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

test("グループの見出しはチェックボックスを使わず選択できる", () => {
  const node = { id: "n", title: "通知案", body: "", category: "", group: "g", x: 0, y: 0 };
  const board = { id: "b", name: "通知", parent: null, kind: "board", nodes: [node],
    edges: [], groups: [{ id: "g", name: "企画" }] };
  const props = { project: { id: "p", files: [board], revision: 0 }, initial: "b", workspaceSlug: "personal" };
  const html = renderToStaticMarkup(createElement(Workspace, props));
  assert.doesNotMatch(html, /type="checkbox"/);
  assert.match(html, /class="[^"]*\bselectable\b[^"]*\bframe\b|class="[^"]*\bframe\b[^"]*\bselectable\b/);
  assert.ok(html.includes("企画（Shift＋クリックで複数選択）"));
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
