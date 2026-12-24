import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();
const { descendants, moveItem } = await import("../src/features/ideas/files.ts");
const { groupFrames, groupSelection, moveMembers, pruneGroups, ungroup } = await import("../src/features/ideas/groups.ts");
const { tree, idea, maxProjectBytes, projectName } = await import("../src/lib/ideas.ts");
const { stampAuthors } = await import("../src/server/domain/ideas/ideas.ts");
const { createIdeaService } = await import("../src/server/application/ideas/ideas.ts");
const { createWorkspaceAccess } = await import("../src/server/application/workspaces/access.ts");
const { createIdeaRoutes } = await import("../src/server/presentation/routes/ideas.ts");
const { connect, linked } = await import("../src/features/ideas/connections.ts");
const { decide } = await import("../src/server/domain/ideas/operations.ts");
const { createRealtime } = await import("../src/server/infrastructure/ideas/realtime.ts");
const { OperationError } = await import("../src/server/domain/workspaces/errors.ts");
hooks.deregister();

const id = () => crypto.randomUUID();
const folder = { kind: "folder", id: id(), name: "企画", deleted: false, parent: null };
const node = { id: id(), title: "通知", x: 1, y: 2, body: "", category: "", group: null };
const second = { ...node, id: id() };
const edge = { source: node.id, target: second.id };
const board = { ...folder, kind: "board", id: id(), nodes: [node, second], edges: [edge], groups: [] };

function createTestIdeaApp(collaboration, realtime) {
  const teamWs = { id: "ws-team", slug: "team-slug", name: "開発チーム", kind: "team", iconId: null };
  const personalWs = { id: "ws-personal", slug: "personal-slug", name: "個人", kind: "personal", iconId: null };
  const teamProjectId = id();
  const personalProjectId = id();

  const memberships = new Map([
    ["alice:team-slug", { workspace: teamWs, memberId: "m1", userId: "alice", role: "owner" }],
    ["bob:team-slug", { workspace: teamWs, memberId: "m2", userId: "bob", role: "member" }],
    ["viewer:team-slug", { workspace: teamWs, memberId: "m3", userId: "viewer", role: "observer" }],
    ["alice:personal-slug", { workspace: personalWs, memberId: "m4", userId: "alice", role: "owner" }],
  ]);
  const projectMap = new Map([
    [`${teamWs.id}:${teamProjectId}`, { id: teamProjectId, name: "文化祭アプリ", position: 0 }],
    [`${personalWs.id}:${personalProjectId}`, { id: personalProjectId, name: "個人案", position: 0 }],
  ]);
  const store = new Map();

  const access = createWorkspaceAccess({
    async findMembership(userId, slug) { return memberships.get(`${userId}:${slug}`); },
  });
  const projects = {
    async find(workspaceId, projectId) { return projectMap.get(`${workspaceId}:${projectId}`); },
  };
  const repository = {
    async find({ workspaceId, projectId }) { return store.get(`${workspaceId}:${projectId}`); },
    async save({ workspaceId, projectId }, input, prepare) {
      const key = `${workspaceId}:${projectId}`;
      const existing = store.get(key);
      if (!existing) {
        if (input.revision !== 0) return { status: "conflict", files: [], revision: 0 };
        const files = prepare(undefined);
        const next = { files, revision: 1, operation: input.operation };
        store.set(key, next);
        return { status: "saved", files, revision: 1 };
      }
      if (existing.revision === input.revision) {
        const files = prepare({ files: existing.files, revision: existing.revision });
        const next = { files, revision: existing.revision + 1, operation: input.operation };
        store.set(key, next);
        return { status: "saved", files, revision: next.revision };
      }
      if (existing.operation === input.operation && existing.revision === input.revision + 1) {
        return { status: "saved", files: existing.files, revision: existing.revision };
      }
      return { status: "conflict", files: existing.files, revision: existing.revision };
    },
  };

  const service = createIdeaService(collaboration ?? repository, access, projects, realtime);
  const routes = createIdeaRoutes(service, async (headers) => {
    const uid = headers.get("x-user");
    return uid ? { id: uid, name: uid, email: `${uid}@example.com`, emailVerified: true } : null;
  });
  const app = new Hono();
  app.route("/workspaces/:slug/projects/:projectId/ideas", routes);
  return { app, service, teamProjectId, personalProjectId, memberships };
}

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

test("ボードの入力制限", () => {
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

test("ワークスペース所属・ロール権限・プロジェクト境界・冪等再送・競合検知を検証する", async () => {
  const { app, teamProjectId, personalProjectId } = createTestIdeaApp();
  const teamUrl = `/workspaces/team-slug/projects/${teamProjectId}/ideas`;
  const crossUrl = `/workspaces/team-slug/projects/${personalProjectId}/ideas`;
  const input = { files: [board], revision: 0, operation: id() };

  const get = (url, user = "") => app.request(url, { headers: user ? { "x-user": user } : {} });
  const put = (url, user = "", data = input) => app.request(url, {
    method: "PUT",
    headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) },
    body: JSON.stringify(data),
  });

  // 未ログインは 401
  assert.equal((await get(teamUrl)).status, 401);
  assert.equal((await put(teamUrl)).status, 401);
  // 非メンバーは 404
  assert.equal((await get(teamUrl, "outsider")).status, 404);
  assert.equal((await put(teamUrl, "outsider")).status, 404);
  // チーム slug × 個人用プロジェクト ID の組み合わせは 404
  assert.equal((await get(crossUrl, "alice")).status, 404);
  assert.equal((await put(crossUrl, "alice")).status, 404);
  // observer は閲覧可能だが保存は 403
  assert.equal((await get(teamUrl, "viewer")).status, 200);
  assert.equal((await put(teamUrl, "viewer")).status, 403);

  // member 以上は保存でき、同じ操作 ID の再送は版を進めず成功
  const first = await put(teamUrl, "alice");
  assert.equal(first.status, 200);
  const firstJson = await first.json();
  assert.equal(firstJson.revision, 1);
  assert.deepEqual(firstJson.files[0].nodes.map(n => n.authorId), ["alice", "alice"]);

  const retry = await put(teamUrl, "alice");
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).revision, 1);

  // 別操作の古い版は 409 で最新版を返す
  const conflict = await put(teamUrl, "bob", { ...input, operation: id() });
  assert.equal(conflict.status, 409);
  const conflictJson = await conflict.json();
  assert.equal(conflictJson.revision, 1);
});

test("提案者IDは作成時にサーバーが付与し、別メンバーが編集しても維持される", async () => {
  const { service, teamProjectId } = createTestIdeaApp();
  const aliceTarget = { userId: "alice", slug: "team-slug", projectId: teamProjectId };
  const bobTarget = { userId: "bob", slug: "team-slug", projectId: teamProjectId };

  // alice が作成（偽装した authorId を送っても alice に固定される）
  const firstBoard = { ...board, nodes: [{ ...node, authorId: "spoofed" }], edges: [] };
  const saved1 = await service.save(aliceTarget, { files: [firstBoard], revision: 0, operation: id() });
  assert.equal(saved1.status, "saved");
  assert.equal(saved1.files[0].nodes[0].authorId, "alice");

  // bob が alice の案を編集し、自分の案を追加する
  const bobNode = { ...second, title: "bobの案" };
  const editedBoard = {
    ...firstBoard,
    nodes: [
      { ...saved1.files[0].nodes[0], title: "編集済み", category: "企画", authorId: "bob" },
      bobNode,
    ],
  };
  const saved2 = await service.save(bobTarget, { files: [editedBoard], revision: 1, operation: id() });
  assert.equal(saved2.status, "saved");
  assert.equal(saved2.files[0].nodes[0].authorId, "alice");
  assert.equal(saved2.files[0].nodes[1].authorId, "bob");

  // 単体関数としての stampAuthors も既存提案者を保持する
  const stamped = stampAuthors(saved2.files, saved2.files, "outsider");
  assert.deepEqual(stamped[0].nodes.map(n => n.authorId), ["alice", "bob"]);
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

test("PUTで送信元、メディアタイプ、実サイズ、NUL文字、Cache-Control を確認する", async () => {
  const authOrigin = process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).origin : "http://localhost";
  const { app, teamProjectId } = createTestIdeaApp();
  const url = `/workspaces/team-slug/projects/${teamProjectId}/ideas`;
  const data = { files: [board], revision: 0, operation: id() };
  const send = async (headers = {}, body = JSON.stringify(data)) => {
    const response = await app.request(url, {
      method: "PUT",
      headers: { "x-user": "alice", "content-type": "application/json; charset=utf-8", ...headers },
      body,
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  };
  assert.equal((await send({ origin: "https://foreign.invalid" })).status, 403);
  assert.equal((await send({ "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await send({ "content-type": "text/plain" })).status, 415);
  assert.equal((await send({ "content-length": String(maxProjectBytes + 1) })).status, 413);
  assert.equal((await send({ "content-length": "1" }, " ".repeat(maxProjectBytes) + "{}")).status, 413);
  assert.equal((await send({}, JSON.stringify({ ...data, files: [{ ...board, name: "a\0" }] }))).status, 400);
  const ok = await send({ origin: authOrigin, "sec-fetch-site": "same-origin" });
  assert.equal(ok.status, 200);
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

function collaborative() {
  const a = id(), b = id(), events = [];
  const boards = new Map([a,b].map(key => [key, { ...board, id: key, nodes: [], edges: [], revision: 0, authorColors: {} }]));
  const realtime = createRealtime();
  const { app, teamProjectId, personalProjectId, memberships } = createTestIdeaApp({
    async tree() { return { files: [...boards.values()], authorColors: {} }; },
    async contains({ boardId, projectId }) {
      if (!boards.has(boardId) || projectId !== teamProjectId) throw new OperationError("not-found", "missing");
    },
    async apply(scope, op) {
      await this.contains(scope);
      const current = boards.get(scope.boardId);
      const prior = events.find(e => e.boardId === current.id && e.operationId === op.operationId);
      if (prior) return prior;
      current.authorColors[scope.userId] ??= Object.keys(current.authorColors).length;
      const diff = decide(current, op, scope.userId);
      for (const key of ["nodes", "groups"]) {
        const removed = key === "nodes" ? diff.removedNodes : diff.removedGroups;
        current[key] = current[key].filter(n => !removed.includes(n.id) && !diff[key].some(x => x.id === n.id)).concat(diff[key]);
      }
      current.revision = diff.revision;
      events.push(diff);
      return diff;
    },
    async history({ boardId }, since) { return events.filter(e => e.boardId === boardId && e.revision > since); },
  }, realtime);
  const path = (boardId, project = teamProjectId) => "/workspaces/team-slug/projects/" + project + "/ideas/boards/" + boardId;
  const post = (boardId, op, user = "alice", project) => app.request(path(boardId, project) + "/operations", {
    method: "POST", headers: { "x-user": user, "content-type": "application/json" },
    body: JSON.stringify({ operationId: id(), ...op }),
  });
  const stream = (since, user = "alice") => app.request(path(a) + "/stream?since=" + since, { headers: { "x-user": user } });
  return { a,b,boards,post,stream,personalProjectId,memberships,realtime,teamProjectId };
}
const createNode = n => ({ type: "create-node", node: { ...n, authorId: "fake" }, operationId: id() });
const updateNode = (n, title) => ({ type: "update-node", expectedVersion: 1, node: { ...n, title } });

test("操作再送・ボード分離・所属境界・閲覧権限と提案者の固定", async () => {
  const { a,b,boards,post,personalProjectId } = collaborative();
  const input = createNode(node);
  assert.equal((await post(a,input,"viewer")).status, 403);
  assert.equal((await post(a,input,"alice",personalProjectId)).status, 404);
  const first = await (await post(a,input)).json();
  assert.equal(first.nodes[0].authorId, "alice");
  assert.deepEqual(first.authorColors, { alice: 0 });
  assert.deepEqual(await (await post(a,input)).json(), first);
  assert.equal(boards.get(a).revision, 1);
  assert.equal(boards.get(a).nodes.length, 1);
  assert.equal(boards.get(b).revision, 0);
  assert.equal((await post(b,createNode(second))).status, 200);
  assert.equal((await post(a,{type:"connect-edge",edge})).status, 409);
  assert.equal((await post(a,createNode({ ...second,group:id() }))).status, 409);
  const edited = await (await post(a,updateNode(node,"変更"),"bob")).json();
  assert.equal(edited.nodes[0].authorId, "alice");
  assert.equal(boards.get(a).authorColors.alice, 0);
  assert.equal(boards.get(b).revision, 1);
});

test("別ノードは同じ開始版から保存可能、同ノードは最新版で409、一括移動は全件取消、削除後は404", async () => {
  const { a,boards,post } = collaborative();
  await post(a,createNode(node));
  await post(a,createNode(second));
  const edits = await Promise.all([post(a,updateNode(node,"先着")), post(a,updateNode(second,"別"),"bob")]);
  assert.deepEqual(edits.map(r => r.status), [200,200]);
  const late = await post(a,updateNode(node,"後着"),"bob");
  assert.equal(late.status,409);
  const { code,latest } = await late.json();
  assert.equal(code,"node-conflict");
  assert.equal(latest.title,"先着");
  const move = await post(a,{type:"move-nodes",nodes:[{id:node.id,expectedVersion:2,x:10,y:20},
    {id:second.id,expectedVersion:1,x:30,y:40}]});
  assert.equal(move.status,409);
  assert.equal(boards.get(a).revision,4);
  assert.equal(boards.get(a).nodes.find(n => n.id === node.id).x,node.x);
  await post(a,{type:"delete-nodes",nodes:[{id:node.id,expectedVersion:2}]});
  const gone = await post(a,updateNode(node,"削除後"));
  assert.equal(gone.status,404);
  assert.deepEqual(await gone.json(),{code:"node-deleted"});
});

test("SSE は指定版以降だけを順に流し、別ボードを混ぜず、降格時に購読を解除する", async () => {
  const { a,b,stream,post,memberships,realtime,teamProjectId } = collaborative();
  await post(a,createNode(node));
  await post(b,createNode(second));
  await post(a,updateNode(node,"保存"));
  await post(a,createNode({...second,id:id()}));
  const response = await stream(1,"bob");
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let body = "";
  async function until(text) {
    while (!body.includes(text)) {
      const chunk = await reader.read();
      assert.equal(chunk.done,false);
      body += chunk.value;
    }
  }
  try {
    await until("event: presence");
    assert.deepEqual([...body.matchAll(/"revision":(\d+)/g)].map(m => Number(m[1])),[2,3]);
    assert.ok(!body.includes(b));
    memberships.get("bob:team-slug").role = "observer";
    const key = "ws-team/" + teamProjectId + "/" + a + "/";
    realtime.publish(key);
    await until("access-revoked");
    assert.match(body, /"status":403/);
    await reader.read();
    assert.deepEqual(realtime.list(key),[]);
  } finally { await reader.cancel(); }
});

test("接続中のタブごとに編集中のノードを保持し、別ボードには通知しない", () => {
  const rooms = createRealtime();
  let elsewhere = 0;
  const end = rooms.join("b", "alice", "tab", () => elsewhere++);
  const leave = rooms.join("a", "alice", "tab", () => {});
  const other = rooms.join("a", "alice", "second", () => {});
  rooms.editing("a", "alice", "tab", node.id);
  assert.deepEqual(rooms.list("a").map(c => c.editingNodeId), [node.id,null]);
  assert.equal(elsewhere, 1);
  leave();
  leave();
  assert.deepEqual(rooms.list("a"), [{userId:"alice",editingNodeId:null}]);
  other();
  end();
  assert.deepEqual(rooms.list("a"), []);
});

test("グループの入れ子、循環の拒否、空グループの削除と逆方向の接続を検証する", () => {
  const inner = id(), outer = id();
  const state = { ...board, revision: 1, authorColors: {}, groups: [{id:inner,parent:null,version:1,name:"子"}],
    nodes:[{...node,group:inner,version:1},{...second,version:1}] };
  const apply = op => decide(state,{operationId:id(),...op},"alice");
  const input = {type:"create-group",group:{id:outer,name:"親",parent:null},nodes:[{id:second.id,expectedVersion:1}],
    children:[{id:inner,expectedVersion:1}]};
  const grouped = apply(input);
  assert.equal(grouped.groups.find(g=>g.id===inner).parent,outer);
  assert.equal(grouped.nodes[0].version,2);
  assert.throws(()=>apply({...input,group:{...input.group,parent:inner}}),OperationError);
  const removed = apply({type:"delete-nodes",nodes:[{id:node.id,expectedVersion:1}]});
  assert.deepEqual(removed.removedGroups,[inner]);
  assert.equal(removed.removedEdges.length,1);
  assert.throws(()=>apply({type:"connect-edge",edge}),OperationError);
  assert.deepEqual(apply({type:"connect-edge",edge:{source:edge.target,target:edge.source}}).edges,[{...edge,bidirectional:true}]);
});

test("個人ボードの購読は所有者本人だけに限定し、プレゼンスを配信しない", async () => {
  const realtime = createRealtime();
  const {service,personalProjectId,memberships} = createTestIdeaApp({
    async tree() { return {files:[],authorColors:{}}; },
    async ownsPersonal(ws,user) { return ws === "ws-personal" && user === "alice"; },
    async contains() {},
    async history() { return []; },
  },realtime);
  const target = { userId:"alice", slug:"personal-slug", projectId:personalProjectId };
  const room = await service.subscription(target,board.id,"tab");
  const leave = room.join(()=>{});
  assert.deepEqual((await room.read(0)).presence,[]);
  memberships.set("bob:personal-slug",{...memberships.get("alice:personal-slug"),userId:"bob"});
  await assert.rejects(service.subscription({...target,userId:"bob"},board.id,"tab2"),e=>e.kind==="not-found");
  leave();
});

test("ツリー操作はプロジェクト内の編集者に限り種別・対象IDを渡す", async () => {
  const calls = [];
  const {app,teamProjectId} = createTestIdeaApp({
    async tree(){return {files:[],authorColors:{}};},
    async change(scope,input){calls.push(input); return {files:[],authorColors:{}};},
  });
  const base = "/workspaces/team-slug/projects/" + teamProjectId + "/ideas/";
  const request = (url,method,user="alice")=>app.request(base+url,{method,
    headers:{"x-user":user,"content-type":"application/json"},
    body:method==="DELETE"?undefined:JSON.stringify({name:"企画",parent:null,position:0})});
  assert.equal((await request("folders","POST","viewer")).status,403);
  for (const kind of ["folder","board"]) {
    const path = kind+"s";
    assert.equal((await request(path,"POST")).status,200);
    const key = calls.at(-1).id;
    assert.equal((await request(path+"/"+key,"PATCH")).status,200);
    assert.equal(calls.at(-1).id,key);
    assert.equal((await request(path+"/"+key,"DELETE")).status,200);
    assert.deepEqual(calls.at(-1),{kind,id:key,action:"delete"});
  }
});

test("SSE のプレゼンスに変化がなければ ping を送り、ボード削除を権限喪失と区別する",async()=>{
  const {a,boards,stream,realtime,teamProjectId} = collaborative();
  const key = "ws-team/"+teamProjectId+"/"+a+"/";
  const response = await stream(0);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    assert.match((await reader.read()).value,/event: presence/);
    realtime.publish(key);
    assert.match((await reader.read()).value,/event: ping/);
    boards.delete(a);
    realtime.publish(key);
    assert.match((await reader.read()).value,/event: board-deleted/);
    assert.ok((await reader.read()).done);
    assert.deepEqual(realtime.list(key),[]);
  } finally { await reader.cancel(); }
});

test("未採番の提案者色を差分に undefined として含めない",()=>{
  const diff = decide({...board,nodes:[],edges:[],revision:0,authorColors:{}},createNode(node),"alice");
  assert.deepEqual(diff.authorColors,{});
});
