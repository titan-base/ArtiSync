import assert from "node:assert/strict";
import { test } from "node:test";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();
const { descendants, moveItem } = await import("../src/features/ideas/files.ts");
const { groupFrames, groupSelection, moveMembers, pruneGroups, ungroup } = await import("../src/features/ideas/groups.ts");
const { tree, idea, maxProjectBytes, projectName } = await import("../src/lib/ideas.ts");
const { createIdeaService } = await import("../src/server/application/ideas/projects.ts");
const { createIdeaRoutes } = await import("../src/server/presentation/routes/ideas.ts");
const { connect, linked } = await import("../src/features/ideas/connections.ts");
hooks.deregister();

const id = () => crypto.randomUUID();
const folder = { kind: "folder", id: id(), name: "企画", deleted: false, parent: null };
const node = { id: id(), title: "通知", x: 1, y: 2, body: "", category: "", group: null };
const second = { ...node, id: id() };
const edge = { source: node.id, target: second.id };
const board = { ...folder, kind: "board", id: id(), nodes: [node, second], edges: [edge], groups: [] };

test("逆向きの接続で元の線の両端に矢印を付け、保存後も重複を防ぐ", () => {
  const first = { ...edge, sourceHandle: "top", targetHandle: "bottom" };
  const reverse = { source: edge.target, target: edge.source };
  const edges = connect([], first);
  assert.equal(linked(edges, reverse.source, reverse.target), false);
  assert.equal(connect(edges, first), edges);
  const both = connect(edges, reverse);
  const saved = tree.parse([{ ...board, edges: both }])[0].edges;
  assert.deepEqual(saved, [{ ...first, bidirectional: true }]);
  assert.equal(connect(saved, reverse), saved);
  assert.equal(connect(saved, first), saved);
});

test("既存のグループ同士をまとめ、親の移動と解除で子の構成、内容、接続を維持する", () => {
  const a = id(), b = id(), outer = id();
  const original = { ...board,
    groups: [{ id: a, name: "企画" }, { id: b, name: "実装" }],
    nodes: [{ ...node, group: a, body: "内容\n詳細" }, { ...second, group: b, x: 350 }],
  };
  const nested = groupSelection(original, [a, b], outer, "全体");
  const [saved] = tree.parse([pruneGroups(nested)]);
  assert.equal(saved.groups.length, 3);
  assert.equal(saved.groups[0].parent, outer);
  assert.equal(saved.groups[1].parent, outer);
  const frames = groupFrames(saved.groups, saved.nodes, () => 48);
  const parent = frames.get(outer);
  assert.ok(parent.y < frames.get(a).y);
  assert.ok(parent.width > frames.get(b).width);
  const moved = moveMembers(saved, frames, { [outer]: { x: parent.x + 22, y: parent.y - 30 } });
  assert.deepEqual(moved, original.nodes.map(n => ({ ...n, x: n.x + 22, y: n.y - 30 })));
  const restored = ungroup({ ...saved, nodes: moved }, saved.groups[2]);
  assert.deepEqual(restored.nodes, moved);
  assert.deepEqual(restored.edges, original.edges);
  assert.deepEqual(restored.groups.map(g => g.parent), [null, null]);
  assert.equal(groupSelection(saved, [a, outer], id(), "循環"), undefined);
  assert.deepEqual(pruneGroups({ ...saved, nodes: [] }).groups, []);
});

test("グループの自己参照・循環・存在しない親を拒否する", () => {
  const a = id(), b = id();
  for (const parent of [a, b, id()]) {
    const groups = [{ id: a, name: "A", parent }, { id: b, name: "B", parent: a }];
    assert.equal(tree.safeParse([{ ...board, groups }]).success, false);
  }
});

test("上下左右の接続位置を保持し、位置指定のない既存の線も読み込める", () => {
  const sides = ["left", "right", "top", "bottom"];
  for (const sourceHandle of sides) {
    for (const targetHandle of sides) {
      const edges = [{ ...edge, sourceHandle, targetHandle }];
      assert.deepEqual(tree.parse([{ ...board, edges }])[0].edges, edges);
    }
  }
  assert.deepEqual(tree.parse([board])[0].edges, [edge]);
  assert.equal(tree.safeParse([{ ...board, edges: [{ ...edge, targetHandle: "center" }] }]).success, false);
});

test("個人ボードの入力制限", () => {
  for (const title of [" ", "案".repeat(101)]) assert.equal(idea.safeParse({ ...node, title }).success, false);
  assert.equal(idea.safeParse({ ...node, title: "案".repeat(100) }).success, true);
  assert.equal(idea.safeParse({ ...node, body: "a".repeat(2001) }).success, false);
});

test("循環・ボード配下への移動と別ボードの接続先を拒否", () => {
  const child = { ...folder, id: id(), parent: folder.id };
  assert.ok(tree.safeParse([folder, child, board]).success);
  assert.ok(!tree.safeParse([{ ...folder, parent: child.id }, child]).success);
  assert.ok(!tree.safeParse([{ ...folder, parent: board.id }, board]).success);
  for (const target of [id(), node.id]) {
    assert.ok(!tree.safeParse([{ ...board, edges: [{ ...edge, target }] }]).success);
  }
  assert.ok(!tree.safeParse([{ ...board, edges: [edge, { source: second.id, target: node.id }] }]).success);
});

test("本人のみ保存可能。同一操作の再送は成功し、別操作の古い版は拒否", async () => {
  const project = id();
  let saved = { revision: 0 };
  const routes = createIdeaRoutes(createIdeaService({
    async update(owner, key, input) {
      if (owner !== "me" || key !== project || input.revision !== saved.revision) return false;
      saved = { ...input, revision: saved.revision + 1 };
      return true;
    },
    async find(owner, key) { if (owner === "me" && key === project) return saved; },
  }), async headers => headers.get("owner"));
  const input = { files: [board], revision: 0, operation: id() };
  const save = async (owner, data = input) => (await routes.request("/" + project, {
    method: "PUT", headers: { owner, "Content-Type": "application/json" }, body: JSON.stringify(data),
  })).status;
  assert.equal(await save(""), 401);
  assert.equal(await save("other"), 404);
  assert.equal(await save("me"), 200);
  assert.equal(await save("me"), 200);
  assert.equal(await save("me", { ...input, operation: id() }), 409);
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.files, [board]);
});

test("分類の正規化、NUL文字、配列上限を検査する", () => {
  assert.equal(idea.parse({ ...node, category: " 未分類 " }).category, "");
  assert.equal(idea.parse({ ...node, category: " 通知 " }).category, "通知");
  const nul = "a\0b";
  assert.ok(!projectName.safeParse(nul).success);
  for (const key of ["title", "body", "category"]) {
    assert.ok(!idea.safeParse({ ...node, [key]: nul }).success);
  }
  for (const file of [board, folder]) assert.ok(!tree.safeParse([{ ...file, name: nul }]).success);
  assert.ok(!tree.safeParse([{ ...board, groups: [{ id: id(), name: nul }] }]).success);
  const many = n => Array.from({ length: n }, () => ({ ...folder, id: id() }));
  assert.ok(tree.safeParse(many(1000)).success);
  assert.ok(!tree.safeParse(many(1001)).success);
  const tooMany = [
    { nodes: Array.from({ length: 3001 }, () => ({ ...node, id: id() })) },
    { groups: Array.from({ length: 1001 }, () => ({ id: id(), name: "組" })) },
    { edges: Array(10001).fill(edge) },
  ];
  for (const data of tooMany) {
    const result = tree.safeParse([{ ...board, ...data }]);
    assert.ok(!result.success && result.error.issues.some(i => i.code === "too_big"));
  }
});

test("POSTとPUTで送信元、メディアタイプ、実サイズを確認し、作成成功は201", async () => {
  const authOrigin = process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).origin : "http://localhost";
  const routes = createIdeaRoutes({
    create: async () => folder.id,
    save: async () => "saved",
  }, async () => "me");
  for (const method of ["POST", "PUT"]) {
    const data = method === "POST" ? { name: "企画" } : { files: [board], revision: 0, operation: id() };
    const send = async (headers = {}, body = JSON.stringify(data)) => {
      const response = await routes.request(method === "POST" ? "/" : "/" + folder.id, {
        method, headers: { "content-type": "application/json; charset=utf-8", ...headers }, body,
      });
      assert.equal(response.headers.get("cache-control"), "no-store");
      return response;
    };
    assert.equal((await send({ origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await send({ "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await send({ origin: authOrigin, "sec-fetch-site": "same-site" })).status, 403);
    assert.equal((await send({ "content-type": "text/plain" })).status, 415);
    assert.equal((await send({ "content-length": String(maxProjectBytes + 1) })).status, 413);
    assert.equal((await send({ "content-length": "1" }, " ".repeat(maxProjectBytes) + "{}")).status, 413);
    const bad = method === "POST" ? { name: "a\0" } : { ...data, files: [{ ...board, name: "a\0" }] };
    assert.equal((await send({}, JSON.stringify(bad))).status, 400);
    const ok = await send({ origin: authOrigin, "sec-fetch-site": "same-origin" });
    assert.equal(ok.status, method === "POST" ? 201 : 200);
    if (method === "POST") assert.equal((await ok.json()).id, folder.id);
  }
});

test("保存結果はHTTPに依存せず同じ操作IDの再送で版を進めない", async () => {
  let current;
  const service = createIdeaService({
    async update(owner, key, input) {
      if (owner !== "me" || current) return false;
      current = { ...input, revision: input.revision + 1 };
      return true;
    },
    async find(owner) { return owner === "me" ? current : undefined; },
  });
  const input = { revision: 2, operation: id(), files: [board] };
  assert.equal(await service.save("me", folder.id, input), "saved");
  assert.equal(await service.save("me", folder.id, input), "saved");
  assert.equal(current.revision, 3);
  assert.equal(await service.save("me", folder.id, { ...input, operation: id() }), "conflict");
  assert.equal(await service.save("other", folder.id, input), "not-found");
});

test("フォルダ前後、配下、末尾への移動と循環の拒否", () => {
  const child = { ...folder, parent: folder.id, id: id() };
  const files = [folder, child, board];
  for (const zone of ["before", "after"]) {
    assert.equal(moveItem(files, board.id, child.id, { id: id(), zone }), files);
  }
  assert.deepEqual([...descendants(files, folder.id)], [folder.id, child.id]);
  assert.equal(moveItem(files, folder.id, child.id), files);
  const before = moveItem(files, board.id, null, { id: folder.id, zone: "before" });
  assert.equal(before[0].id, board.id);
  const after = moveItem(before, board.id, null, { id: folder.id, zone: "after" });
  assert.equal(after[1].id, board.id);
  const inside = moveItem(after, board.id, child.id);
  assert.equal(inside.at(-1).parent, child.id);
  assert.deepEqual(moveItem(inside, board.id, null), files);
});
