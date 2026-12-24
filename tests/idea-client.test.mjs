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
const { buildAuthorMap, resolveAuthor, connectedMembers } = await import("../src/features/ideas/authors.ts");
const { Workspace, IdeaAccessDenied, guardIdeaNavigation } = await import("../src/features/ideas/components/workspace.tsx");
const { Canvas } = await import("../src/features/ideas/components/canvas.tsx");
const { expandDestination } = await import("../src/features/ideas/files.ts");
const { cardHeight, nextPosition, revealCard } = await import("../src/features/ideas/placement.ts");
const { groupFrames, groupHierarchy, moveMembers, separateGroups } = await import("../src/features/ideas/groups.ts");
const { decide } = await import("../src/server/domain/ideas/operations.ts");
const { BoardSession } = await import("../src/features/ideas/board-session.ts");
const { plan, mergeDiff, revisionAction } = await import("../src/features/ideas/board-changes.ts");
const { IdeaConflict } = await import("../src/features/ideas/components/idea-conflict.tsx");
css.deregister();
hooks.deregister();

const personalWorkspace = { slug: "k3f9x2m7qa", name: "個人", kind: "personal" };
const teamWorkspace = { slug: "dev-team", name: "開発チーム", kind: "team" };
const selfUser = { id: "u-alice", name: "田中" };
const bobUser = { id: "u-bob", name: "佐藤" };
const defaultAuthors = buildAuthorMap([selfUser], [], selfUser);

test("提案者ごとにプロジェクト共通の色を割り当て、別ユーザーの案は別色になる", () => {
  const board = {
    id: "b", name: "通知", parent: null, deleted: false, kind: "board",
    nodes: [
      { id: "n1", authorId: selfUser.id, title: "案1", body: "", category: "", group: null, x: 0, y: 0 },
      { id: "n2", authorId: selfUser.id, title: "案2", body: "", category: "", group: null, x: 250, y: 0 },
      { id: "n3", authorId: bobUser.id, title: "案3", body: "", category: "", group: null, x: 500, y: 0 },
    ],
    edges: [],
    groups: [],
  };
  const authors = buildAuthorMap([selfUser, bobUser], [board], selfUser);
  const a1 = resolveAuthor(authors, board.nodes[0].authorId, selfUser);
  const a2 = resolveAuthor(authors, board.nodes[1].authorId, selfUser);
  const b1 = resolveAuthor(authors, board.nodes[2].authorId, selfUser);
  assert.equal(a1.color.bg, a2.color.bg);
  assert.notEqual(a1.color.bg, b1.color.bg);
  assert.equal(b1.name, "佐藤");

  const teamHtml = renderToStaticMarkup(createElement(Workspace, {
    workspace: teamWorkspace,
    project: { id: "p", name: "文化祭アプリ", files: [board], revision: 1 },
    currentUser: selfUser,
    members: [selfUser, bobUser],
    initial: "b",
  }));
  assert.ok(teamHtml.includes("メンバー 2人"));
  assert.ok(!teamHtml.includes("本人のみ"));
  assert.ok(teamHtml.includes("提案者 田中"));
  assert.ok(teamHtml.includes("提案者 佐藤"));
});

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
  const html = renderToStaticMarkup(createElement(Canvas, { board, currentUser: selfUser, authors: defaultAuthors }));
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
  const props = {
    workspace: personalWorkspace,
    project: { id: "p", name: "個人案", files: [board], revision: 0 },
    currentUser: selfUser,
  };
  for (const initial of [undefined, board.id]) {
    const html = renderToStaticMarkup(createElement(Workspace, { ...props, initial }));
    assert.match(html, /id="idea-details"/);
    assert.match(html, /詳細をたたむ/);
    assert.match(html, /アイデアを選択してください/);
    assert.match(html, /本人のみ/);
  }
  for (const id of ["b", "c"]) {
    const html = renderToStaticMarkup(createElement(Canvas, {
      board: { ...board, id }, currentUser: selfUser, authors: defaultAuthors, detailsOpen: false,
    }));
    assert.doesNotMatch(html, /id="idea-details"/);
    assert.match(html, /アイデアを入力して Enter/);
  }
});

test("閲覧専用では一覧とズームを残し、編集ボタンとクイック入力を隠す", () => {
  const node = { id: "n", title: "通知案", body: "", category: "", group: null, x: 0, y: 0 };
  const board = { id: "b", name: "通知", parent: null, kind: "board", nodes: [node], edges: [], groups: [] };
  const props = {
    workspace: teamWorkspace,
    project: { id: "p", name: "文化祭アプリ", files: [board], revision: 0 },
    currentUser: selfUser,
    members: [selfUser, bobUser],
    initial: "b",
  };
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
  const props = {
    workspace: personalWorkspace,
    project: { id: "p", name: "個人案", files: [board], revision: 0 },
    currentUser: selfUser,
    initial: "b",
  };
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

const uuid = () => crypto.randomUUID();
const card = { id: uuid(), title: "元", category: "", body: "", x: 0, y: 0, group: null, version: 1 };
const snapshot = { id: uuid(), kind: "board", name: "案", deleted: false, parent: null,
  revision: 2, authorColors: {}, nodes: [card], groups: [], edges: [] };

test("受信済みの版を無視し、欠落時は再取得、編集中の版番号を保持する", () => {
  const newer = { ...snapshot, nodes: [{ ...card, version: 2, title: "相手" }] };
  const change = plan(newer, { ...snapshot, nodes: [{ ...card, title: "自分" }] });
  assert.equal(change.op.expectedVersion, 1);
  const diff = { ...change.preview, revision: 3 };
  assert.equal(revisionAction(snapshot.id, 2, diff), "apply");
  assert.equal(revisionAction(snapshot.id, 3, diff), "ignore");
  assert.equal(revisionAction(snapshot.id, 1, diff), "reload");
  const other = { ...snapshot, id: uuid() };
  assert.equal(mergeDiff(other, diff), other);
  assert.equal(mergeDiff(snapshot, diff).nodes[0].title, "自分");
});

test("競合時の比較表示と削除後の追加は権限に従う", () => {
  const render = (latest, canEdit) => renderToStaticMarkup(createElement(IdeaConflict,
    { draft: card, latest, canEdit, board: snapshot, resolve() {} }));
  const conflict = render({ ...card, title: "相手" }, true);
  for (const label of ["相手","元","内容","分類","グループ","最新版に反映","自分の変更を破棄"]) assert.ok(conflict.includes(label));
  assert.match(render(undefined,true),/新しいアイデアとして追加/);
  assert.doesNotMatch(render(undefined,false),/新しいアイデアとして追加/);
  assert.deepEqual(buildAuthorMap([selfUser],[],selfUser,{[selfUser.id]:3}).get(selfUser.id).color.dot,"#ea580c");
});

test("切断中は確定を停止し、切替後も未確認操作を元ボードに同じIDで再送する", async t => {
  const streams = [], requests = [];
  const second = { ...snapshot, id: uuid(), nodes: [] };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const prev = { window: globalThis.window, EventSource: globalThis.EventSource };
  globalThis.window = new EventTarget();
  globalThis.EventSource = class extends EventTarget {
    constructor(url) { super(); this.url = url; streams.push(this); }
    close() { this.closed = true; }
    ready() { this.dispatchEvent(new MessageEvent("presence",{ data: JSON.stringify({members:[],editable:true}) })); }
  };
  let finish;
  t.after(() => { finish?.(); Object.assign(globalThis, prev); });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (!init.body) return Response.json(url.endsWith(snapshot.id) ? snapshot : second);
    const op = JSON.parse(init.body);
    requests.push({ url, op });
    if (requests.length === 1) throw Error("切断");
    return Response.json({ ...pending.preview, revision: 3, operationId: op.operationId });
  });
  const session = new BoardSession("/ideas", [snapshot,second], {});
  const next = { ...snapshot, nodes: [{ ...card, title: "入力中" }] };
  const pending = plan(snapshot,next);
  const stop = session.start(snapshot.id,true);
  await tick();
  streams[0].ready();
  assert.ok(session.commit(snapshot,next));
  await tick();
  assert.ok(session.snapshot().offline);
  assert.equal(session.commit(snapshot,next),false);
  const warning = new Event("beforeunload",{ cancelable:true });
  window.dispatchEvent(warning);
  assert.ok(warning.defaultPrevented);
  stop();
  assert.ok(streams[0].closed);
  finish = session.start(second.id,true);
  await tick();
  streams[1].ready();
  await tick();
  assert.equal(requests.length,2);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(requests[1].url, "/ideas/boards/" + snapshot.id + "/operations");
  assert.deepEqual(session.snapshot().files[1].nodes,[]);
});

const tick = () => new Promise(resolve => setImmediate(resolve));
function sessionFixture(t, files, request) {
  const streams = [];
  const previous = { window: globalThis.window, EventSource: globalThis.EventSource };
  globalThis.window = new EventTarget();
  globalThis.EventSource = class extends EventTarget {
    constructor(url) { super(); this.url = url; streams.push(this); }
    close() { this.closed = true; }
    send(type, data = {}) {
      this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
    }
    ready() { this.send("presence", { members: [], editable: true }); }
  };
  t.mock.method(globalThis, "fetch", request);
  const session = new BoardSession("/ideas", files, {}, files[0].id);
  let stop;
  function open(id) {
    stop?.();
    stop = session.start(id, true);
  }
  t.after(() => { stop?.(); Object.assign(globalThis, previous); });
  open(files[0].id);
  return { session, streams, open };
}

test("削除通知・ツリーからの消失・ボード404は他ボードを残し、権限喪失時だけ全体を非表示にする", async t => {
  for (const mode of ["board-deleted", "tree", "404", "access-revoked"]) await t.test(mode, async t => {
    const other = { ...snapshot, id: uuid() };
    const empty = { ...snapshot, nodes: [] };
    delete empty.revision;
    const {session,streams} = sessionFixture(t, [mode === "404" ? empty : snapshot, other], async url =>
      url.endsWith("/tree") ? Response.json({files:[other],authorColors:{}}) : Response.json({}, {status:404}));
    if (mode !== "404") {
      streams[0].ready();
      if (mode === "tree") window.dispatchEvent(new Event("focus"));
      else streams[0].send(mode, {status:404});
    }
    await tick();
    const state = session.snapshot();
    if (mode === "access-revoked") {
      assert.ok(state.hidden);
      const html = renderToStaticMarkup(createElement(IdeaAccessDenied));
      assert.match(html,/このボードを閲覧する権限がありません/);
      assert.match(html,/href="\/"[^>]*>ダッシュボードへ戻る/);
    } else {
      assert.equal(state.hidden,false);
      assert.equal(state.boardRemoved,snapshot.id);
      assert.deepEqual(state.files.map(f=>f.id),[other.id]);
      assert.equal(state.status,"開いていたボードは削除されました");
      assert.equal(state.loading,false);
    }
    if (streams.length) assert.ok(streams[0].closed);
  });
});

test("ボード未取得時は空状態を出さず、SSRの接続人数は未確定として扱う", () => {
  const empty = { ...snapshot, nodes: [] };
  delete empty.revision;
  const props = { workspace:teamWorkspace, currentUser:selfUser, members:[selfUser],
    project:{id:"p",name:"チーム企画",files:[empty],authorColors:{}} };
  const loading = renderToStaticMarkup(createElement(Workspace,{...props,initial:empty.id}));
  assert.match(loading,/ボードを読み込んでいます/);
  assert.doesNotMatch(loading,/最初のアイデアを追加|まだアイデアがありません|メンバー 0人/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(Workspace,props)),/メンバー 0人/);
  const participants = [selfUser, bobUser, bobUser].map(m=>({userId:m.id}));
  assert.deepEqual(connectedMembers([selfUser],participants),[selfUser,{id:bobUser.id,name:"メンバー"}]);
});

test("競合確認中の主ボタンは無効のまま残り、旧ボードの最新の版に対して上書きする",async t=>{
  const other = {...snapshot,id:uuid(),nodes:[]};
  const latest = {...card,title:"相手",version:2};
  const newer = {...latest,title:"再編集",version:3};
  const response = Promise.withResolvers(), reload = Promise.withResolvers();
  const posted = [];
  const {session,streams,open} = sessionFixture(t,[snapshot,other],async (url,init)=>{
    if (url.endsWith("/operations")) {
      const op = JSON.parse(init.body);
      posted.push({url,op});
      if (posted.length === 1) return response.promise;
      return Response.json({...pending.preview,operationId:op.operationId,revision:5});
    }
    if (url.endsWith(other.id)) return Response.json(other);
    return reload.promise;
  });
  streams[0].ready();
  const next = {...snapshot,nodes:[{...card,title:"自分"}]};
  const pending = plan(snapshot,next);
  assert.ok(session.commit(snapshot,next));
  open(other.id);
  await tick();
  streams[1].ready();
  response.resolve(Response.json({code:"node-conflict",latest},{status:409}));
  await tick();
  const busy = session.snapshot();
  assert.ok(busy.checking);
  const html = renderToStaticMarkup(createElement(IdeaConflict,{...busy.conflict,canEdit:true,busy:busy.checking,resolve:session.resolve}));
  assert.match(html,/disabled=""[^>]*>最新状態を確認中…/);
  assert.doesNotMatch(html,/id="conflict-title"/);
  reload.resolve(Response.json({...snapshot,nodes:[newer],revision:4}));
  await tick();
  assert.equal(session.snapshot().checking,false);
  assert.equal(session.snapshot().conflict.latest.version,3);
  session.resolve(true);
  await tick();
  assert.equal(posted.length,2);
  assert.equal(posted[1].url,posted[0].url);
  assert.equal(posted[1].op.expectedVersion,3);
  assert.equal(posted[1].op.node.title,"自分");
  assert.equal(streams[1].closed,undefined);
});

test("HTTPの次々版が先着してもSSEの直後の版を待ち、再取得せず順番に反映する",async t=>{
  const other = {...card,id:uuid(),title:"他"};
  const board = {...snapshot,nodes:[card,other]};
  const own = {...board,nodes:[{...card,title:"自分"},other]};
  const remote = {...board,nodes:[card,{...other,title:"相手"}]};
  const calls = [];
  const {session,streams} = sessionFixture(t,[board],async (url,init)=>{
    calls.push(url);
    const op = JSON.parse(init.body);
    return Response.json({...plan(board,own).preview,revision:4,operationId:op.operationId});
  });
  assert.match(streams[0].url,/since=2/);
  streams[0].ready();
  let first=0, second=0;
  const off = session.subscribe(()=>first++);
  session.subscribe(()=>second++);
  session.commit(board,own);
  await tick();
  assert.ok(first>0 && first===second);
  off();
  streams[0].send("operation",{...plan(board,remote).preview,revision:3});
  await new Promise(resolve=>setTimeout(resolve,450));
  assert.equal(calls.length,1);
  assert.equal(streams.length,1);
  assert.ok(!streams[0].closed);
  assert.ok(second>first);
  assert.deepEqual(session.snapshot().files[0].nodes.map(n=>n.title),["自分","相手"]);
});

test("欠落版を待つ間に別ノードを確定しても先着した内容・版・提案者色を維持する", async t => {
  const second = { ...card, id: uuid() };
  const third = { ...card, id: uuid() };
  const board = { ...snapshot, nodes: [card, second, third] };
  const firstEdit = { ...board, nodes: [{ ...card, title: "先着" }, second, third] };
  const remote = { ...board, nodes: [card, second, { ...third, title: "相手" }] };
  const reply = Promise.withResolvers();
  const posted = [];
  const { session, streams } = sessionFixture(t, [board], async (url, init) => {
    const op = JSON.parse(init.body);
    posted.push(op);
    if (posted.length === 2) return reply.promise;
    return Response.json({ ...plan(board, firstEdit).preview, revision: 4,
      operationId: op.operationId, authorColors: { alice: 3 } });
  });
  streams[0].ready();
  assert.ok(session.commit(board, firstEdit));
  await tick();
  const current = () => session.snapshot().files[0];
  const before = current();
  const next = { ...before, nodes: before.nodes.map(n => n.id === second.id ? { ...n, title: "連続" } : n) };
  assert.ok(session.commit(before, next));
  const values = () => current().nodes.map(n => [n.title, n.version]);
  assert.deepEqual(values(), [["先着", 2], ["連続", 2], [third.title, 1]]);
  assert.equal(session.snapshot().colors.alice, 3);
  streams[0].send("operation", { ...plan(board, remote).preview, revision: 3 });
  const expected = [["先着", 2], ["連続", 2], ["相手", 2]];
  assert.deepEqual(values(), expected);
  reply.resolve(Response.json({ ...plan(before, next).preview, revision: 5, operationId: posted[1].operationId }));
  await tick();
  assert.deepEqual(values(), expected);
  assert.equal(current().revision, 5);
});

test("ボード削除後にフォルダを作成すると削除通知が消えて保存済みになる", async t => {
  const folder = { id: uuid(), kind: "folder", parent: null, name: "企画", deleted: false };
  const { session, streams } = sessionFixture(t, [snapshot], async url =>
    Response.json({ files: url.endsWith("/folders") ? [folder] : [], authorColors: {} }));
  streams[0].ready();
  streams[0].send("board-deleted");
  await tick();
  assert.equal(session.snapshot().boardRemoved, snapshot.id);
  assert.ok(await session.change({ action: "create", kind: "folder", id: folder.id, name: folder.name }));
  assert.equal(session.snapshot().boardRemoved, undefined);
  assert.equal(session.snapshot().status, "保存済み");
});

for (const mode of ["破棄", "上書き", "削除後の追加", "接続先削除", "逆向き"]) {
  test("連続更新の競合時に最後の入力と接続を安全に処理する / " + mode, async t => {
    const other = { ...card, id: uuid(), title: "別" };
    const target = { ...card, id: uuid(), title: "接続先" };
    const board = { ...snapshot, nodes: [card, other, target] };
    const latest = { ...card, version: 2, body: "B" };
    const gone = mode === "削除後の追加";
    const edge = { source: card.id, target: target.id };
    let server = { ...board, authorColors: { alice: 0 }, revision: 3,
      nodes: [...(gone ? [] : [latest]), other, ...(mode === "接続先削除" ? [] : [target])],
      edges: mode === "逆向き" ? [{ source: target.id, target: card.id }] : [] };
    const first = Promise.withResolvers();
    const requests = [];
    const { session, streams } = sessionFixture(t, [board], async (url, init) => {
      if (!init.body) return Response.json(server);
      const op = JSON.parse(init.body);
      requests.push(op);
      if (requests.length === 1) return first.promise;
      const diff = decide(server, op, "alice");
      server = { ...mergeDiff(server, diff), revision: diff.revision };
      return Response.json(diff);
    });
    streams[0].ready();
    function edit(id, title, link) {
      const current = session.snapshot().files[0];
      assert.ok(session.commit(current, { ...current,
        nodes: current.nodes.map(n => n.id === id ? { ...n, title } : n),
        edges: link ? [edge] : current.edges }));
    }
    edit(card.id, "A1", mode !== "上書き");
    edit(card.id, "A2", mode === "上書き");
    edit(other.id, "独立");
    assert.ok(session.snapshot().pending);
    first.resolve(gone ? Response.json({ code: "node-deleted" }, { status: 404 }) :
      Response.json({ code: "node-conflict", latest }, { status: 409 }));
    await tick();
    const problem = session.snapshot().conflict;
    assert.equal(problem.draft.title, "A2");
    assert.deepEqual(problem.link, edge);
    const html = renderToStaticMarkup(createElement(IdeaConflict, { ...problem, board: server, canEdit: true, resolve() {} }));
    assert.match(html, /追加予定の接続先/);
    assert.ok(html.includes(mode === "接続先削除" ? "削除済み" : "接続先"));
    session.resolve(mode !== "破棄");
    await tick();
    assert.equal(requests.at(-1).node.id, other.id);
    assert.equal(server.nodes.find(n => n.id === other.id).title, "独立");
    assert.equal(session.snapshot().pending, false);
    if (mode === "破棄") {
      assert.equal(requests.length, 2);
      assert.deepEqual(server.nodes.find(n => n.id === card.id), latest);
      assert.deepEqual(server.edges, []);
    } else {
      assert.equal(requests.length, 3);
      const retry = requests[1];
      assert.equal(retry.node.title, "A2");
      assert.notEqual(retry.operationId, requests[0].operationId);
      if (gone) {
        assert.equal(retry.type, "create-node");
        assert.notEqual(retry.node.id, card.id);
      } else assert.equal(retry.expectedVersion, 2);
      if (mode === "接続先削除") assert.equal(retry.link, undefined);
      else {
        assert.deepEqual(retry.link, { ...edge, source: retry.node.id });
        assert.equal(server.edges.length, 1);
        if (mode === "逆向き") assert.ok(server.edges[0].bidirectional);
      }
    }
  });
}

test("削除対象の不一致で最新ツリーを取得し、再確認を促す", async t => {
  const folder = { id: uuid(), kind: "folder", name: "親", parent: null, deleted: false };
  const moved = { ...snapshot, parent: folder.id };
  const calls = [];
  const { session, streams } = sessionFixture(t, [snapshot, folder], async (url, init) => {
    calls.push([url, init]);
    return init.method === "DELETE" ? Response.json({}, { status: 409 }) :
      Response.json({ files: [folder, moved], authorColors: {} });
  });
  streams[0].ready();
  const ok = await session.change({ action: "delete", id: folder.id, kind: "folder", expectedIds: [folder.id] });
  assert.equal(ok, false);
  assert.deepEqual(JSON.parse(calls[0][1].body), { expectedIds: [folder.id] });
  assert.equal(calls[1][0], "/ideas/tree");
  assert.equal(session.snapshot().files[1].parent, folder.id);
  assert.match(session.snapshot().status, /削除を中止しました/);
});

test("入力中・保存待ちのヘッダーリンクは破棄の確定時だけ遷移する", t => {
  const previous = globalThis.location;
  globalThis.location = new URL("https://example.org/w/team/p/project/ideas");
  t.after(() => { globalThis.location = previous; });
  const urls = [];
  function click(href, unsaved, modifiers = {}) {
    let dialog, prevented = false;
    const anchor = { href, hasAttribute: () => false };
    guardIdeaNavigation({ button: 0, target: { closest: () => anchor },
      preventDefault() { prevented = true; }, ...modifiers },
      unsaved, options => { dialog = options; }, path => urls.push(path));
    assert.equal(prevented, !!dialog);
    return dialog;
  }
  for (const href of ["/w/team", "/w/team/p/project", "/w/team/p/project/documents"]) {
    const count = urls.length;
    assert.equal(click(href, false), undefined);
    assert.equal(click(href, true, { ctrlKey: true }), undefined);
    const cancelled = click(href, true);
    cancelled.cancel?.();
    assert.equal(urls.length, count);
    click(href, true).submit();
    assert.equal(urls.at(-1), href);
  }
  assert.equal(click(location.href, true), undefined);
});

test("resync は古い購読を閉じて最新スナップショットから再開する", async t => {
  const calls = [];
  const { session, streams } = sessionFixture(t, [snapshot], async url => {
    calls.push(url);
    return Response.json({ ...snapshot, revision: 601, nodes: [{ ...card, title: "再同期済み" }] });
  });
  streams[0].ready();
  streams[0].send("resync");
  assert.equal(session.snapshot().loading, true);
  assert.ok(streams[0].closed);
  await tick();
  assert.deepEqual(calls, ["/ideas/boards/" + snapshot.id]);
  assert.match(streams[1].url, /since=601/);
  streams[1].ready();
  assert.equal(session.snapshot().files[0].nodes[0].title, "再同期済み");
  assert.equal(session.snapshot().loading, false);
});

test("移動が競合したら同じ版に依存した本文更新を送らず、最新ボードを取得する", async t => {
  const posted = [];
  const conflict = Promise.withResolvers();
  const latest = { ...card, body: "他の人の内容", version: 2 };
  const { session, streams } = sessionFixture(t, [snapshot], async (url, init) => {
    if (!init.body) return Response.json({ ...snapshot, nodes: [latest], revision: 3 });
    posted.push(JSON.parse(init.body));
    return conflict.promise;
  });
  streams[0].ready();
  session.commit(snapshot, { ...snapshot, nodes: [{ ...card, x: 200 }] });
  const moved = session.snapshot().files[0];
  session.commit(moved, { ...moved, nodes: [{ ...moved.nodes[0], body: "自分の入力" }] });
  conflict.resolve(Response.json({ code: "node-conflict", latest }, { status: 409 }));
  await tick();
  streams[1].ready();
  await tick();
  assert.deepEqual(posted.map(op => op.type), ["move-nodes"]);
  assert.equal(session.snapshot().pending, false);
  assert.deepEqual(session.snapshot().files[0].nodes, [latest]);
});

test("保存中の権限喪失後は後続操作も手動保存も送信しない", async t => {
  const response = Promise.withResolvers();
  let requests = 0;
  const { session, streams } = sessionFixture(t, [snapshot], async () => {
    requests++;
    return response.promise;
  });
  streams[0].ready();
  for (const title of ["A1", "A2"]) {
    const board = session.snapshot().files[0];
    session.commit(board, { ...board, nodes: [{ ...board.nodes[0], title }] });
  }
  response.resolve(Response.json({}, { status: 403 }));
  await tick();
  await session.flush();
  assert.equal(requests, 1);
  assert.equal(session.snapshot().denied, true);
  assert.equal(session.snapshot().pending, false);
});
