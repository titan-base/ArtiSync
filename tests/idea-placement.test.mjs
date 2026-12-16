import assert from "node:assert/strict";
import { test } from "node:test";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();
const { nextPosition, cardHeight } = await import("../src/features/ideas/placement.ts");
hooks.deregister();

const start = { x: 0, y: 0 };
const end = { x: 1200, y: 800 };

test("連続投稿は既存カードと重なる候補を避けて画面内のランダムな位置に置く", () => {
  const values = [0, 0, 0.75, 0.25];
  const result = nextPosition([{ x: 0, y: 0 }], start, end, "新しい案", () => values.shift());
  assert.deepEqual(result, { point: { x: 738, y: 188 }, pan: false });
});

test("ランダムな候補がすべて埋まっていても空き位置を探せる", () => {
  const result = nextPosition([{ x: 0, y: 0 }], start, end, "案", () => 0);
  assert.deepEqual(result, { point: { x: 240, y: 0 }, pan: false });
});

test("最初は中央、続く8件は周囲の3行3列に配置する", () => {
  const nodes = [];
  for (let i = 0; i < 9; i++) {
    const { point, pan } = nextPosition(nodes, start, end);
    assert.equal(pan, false);
    nodes.push(point);
  }
  assert.deepEqual(nodes[0], { x: 492, y: 376 });
  assert.deepEqual(nodes[1], { x: 732, y: 376 });
  assert.equal(new Set(nodes.map(n => n.x)).size, 3);
  assert.equal(new Set(nodes.map(n => n.y)).size, 3);
  assert.equal(new Set(nodes.map(n => JSON.stringify(n))).size, 9);
});

test("表示範囲が変わっても手動配置した案に揃え、重なる場所は飛ばす", () => {
  const nodes = [{ x: -900, y: 0 }, { x: 323, y: 218 }, { x: 580, y: 230 }];
  assert.deepEqual(nextPosition(nodes, start, end), { point: { x: 323, y: 290 }, pan: false });
});

test("縦長の画面では下の空きを先に使い、満杯で初めて画面移動する", () => {
  const nodes = [{ x: 0, y: 0 }];
  const limit = { x: 216, y: 120 };
  const next = nextPosition(nodes, start, limit);
  assert.deepEqual(next, { point: { x: 0, y: 72 }, pan: false });
  assert.equal(nextPosition([...nodes, next.point], start, limit).pan, true);
});

test("タイトルだけなら高さ48、本文付きの下には本文の高さを確保する", () => {
  assert.equal(cardHeight({ title: "案" }), 48);
  const nodes = [{ x: 0, y: 0, title: "案", body: "詳細" }];
  const next = nextPosition(nodes, start, { x: 216, y: 240 });
  assert.deepEqual(next.point, { x: 0, y: 144 });
});
