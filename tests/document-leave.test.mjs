import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

// Activity は画面を隠すとき、state と ref を残して effect だけを片付ける。その動きを DOM なしで再現する。
const reactFixture = "data:text/javascript," + encodeURIComponent(`
  let slots, index, effects;
  const slot = (create) => slots[index] ? slots[index++] : (slots[index++] = create());
  const changed = (a, b) => !a || !b || a.some((value, i) => !Object.is(value, b[i]));
  export function useState(initial) {
    // 画面を 2 つ以上マウントしても、state を持つ画面だけを描画し直す。
    const owner = slots;
    const own = slot(() => {
      const created = { value: typeof initial === "function" ? initial() : initial };
      created.set = (next) => {
        const value = typeof next === "function" ? next(created.value) : next;
        if (!Object.is(value, created.value)) { created.value = value; owner.dirty(); }
      };
      return created;
    });
    return [own.value, own.set];
  }
  export const useRef = (current) => slot(() => ({ current }));
  export function useCallback(callback, deps) {
    const own = slot(() => ({}));
    if (changed(own.deps, deps)) Object.assign(own, { deps, callback });
    return own.callback;
  }
  export function useEffectEvent(callback) {
    const own = slot(() => { const created = { call: (...args) => created.callback(...args) }; return created; });
    own.callback = callback;
    return own.call;
  }
  export function useEffect(run, deps) {
    const own = slot(() => ({}));
    if (changed(own.deps, deps)) own.stale = true;
    Object.assign(own, { run, deps });
    effects.push(own);
  }
  export const useLayoutEffect = useEffect;
  export function mount(hook) {
    const own = [];
    let visible = true, current, mounted = [];
    const render = () => {
      let again;
      do {
        again = false; slots = own; index = 0; effects = []; own.dirty = () => { again = true; };
        current = hook();
        mounted = effects;
        if (visible) {
          const stale = mounted.filter((effect) => effect.stale || !effect.active);
          for (const effect of stale) effect.cleanup?.();
          for (const effect of stale) { effect.cleanup = effect.run(); effect.active = true; effect.stale = false; }
        }
      } while (again);
      own.dirty = () => queueMicrotask(render);
    };
    render();
    return {
      get current() { return current; },
      render,
      hide() {
        visible = false;
        for (const effect of mounted) { effect.cleanup?.(); effect.cleanup = undefined; effect.active = false; }
      },
      show() { visible = true; render(); },
    };
  }
`);
const authFixture = "data:text/javascript," + encodeURIComponent(
  `export const authClient = { useSession: () => ({ isPending: false, error: null, data: { user: { id: "user" } } }) };`);
const navigationFixture = "data:text/javascript," + encodeURIComponent(
  `export const router = { refresh() {} }; export const useRouter = () => router;`);

const hookUrl = (name) => new URL(`../src/features/documents/hooks/${name}.ts`, import.meta.url).href;
const isolated = new Map(["use-document-drafts", "use-document-list-sync", "use-document-access-refresh"].map((name) => [hookUrl(name) + "#leave", hookUrl(name)]));
const loader = registerTypeScriptHooks();
const mock = registerHooks({
  resolve(specifier, context, next) {
    if (isolated.has(context.parentURL) && specifier === "react") return { url: reactFixture, shortCircuit: true };
    if (isolated.has(context.parentURL) && specifier === "@/lib/auth-client") return { url: authFixture, shortCircuit: true };
    if (isolated.has(context.parentURL) && specifier === "next/navigation") return { url: navigationFixture, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) { return next(isolated.get(url) ?? url, context); },
});
const { mount } = await import(reactFixture);
const { hasStoredDocumentDraft, useDocumentDrafts } = await import(hookUrl("use-document-drafts") + "#leave");
const { useDocumentAccessRefresh } = await import(hookUrl("use-document-access-refresh") + "#leave");
const { router } = await import(navigationFixture);
const { createDocumentRequest, DocumentRequestError } = await import("../src/features/documents/api/documents-api.ts");
const { discardStoredDraft, listDocumentDrafts } = await import("../src/lib/document-draft-storage.ts");
const { useDocumentListSync } = await import(hookUrl("use-document-list-sync") + "#leave");
mock.deregister();
loader.deregister();

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

// 後片付けは登録した順に動くので、画面を閉じる処理を先に登録してから使う。
function browser(context) {
  const values = new Map();
  const storage = {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
  const window = Object.assign(new EventTarget(), {
    setTimeout: (...args) => setTimeout(...args), clearTimeout: (handle) => clearTimeout(handle),
  });
  for (const [name, value] of Object.entries({ window, localStorage: storage, navigator: { onLine: true } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    context.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  return values;
}

const noMove = () => { throw new Error("unexpected move"); };

async function mountDrafts(context, request, locked = new Set(), locate = noMove) {
  let screen;
  context.after(() => screen?.hide());
  const stored = browser(context);
  const entry = { id: "a", title: "Title", body: "old", revision: 1, folderId: null, position: 0 };
  const entries = [entry];
  const state = { locked, readOnly: false, entries };
  const update = () => {};
  screen = mount(() => useDocumentDrafts(request, "user", "/w/team/p/a/documents", state.entries.map(({ id }) => id).join(","), state.locked, update, state.entries,
    { readOnly: state.readOnly, locate }));
  await settle();
  return { screen, stored, state, edit: (body) => { screen.current.change(entry, { title: "Title", body }); return settle(); } };
}

const saved = (options, revision) => ({ status: 200, data: { id: "a", ...JSON.parse(options.body), revision } });

test("leaving the screen saves an edit that was waiting for autosave", async (context) => {
  const request = context.mock.fn(async (path, options) => saved(options, 2));
  const { screen, stored, edit } = await mountDrafts(context, request);
  await edit("new");
  assert.equal(request.mock.callCount(), 0);
  assert.equal(stored.size, 1);
  screen.hide();
  await settle();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(JSON.parse(request.mock.calls[0].arguments[1].body).body, "new");
  assert.equal(stored.size, 0);
  screen.show();
  await settle();
  assert.deepEqual(screen.current.drafts, {});
});

test("leaving during a save also saves what was typed meanwhile", async (context) => {
  const replies = [];
  const request = context.mock.fn((path, options) => new Promise((resolve) => {
    replies.push(() => resolve(saved(options, replies.length + 1)));
  }));
  const { screen, stored, edit } = await mountDrafts(context, request);
  await edit("first");
  void screen.current.save("a");
  await settle();
  await edit("second");
  screen.hide();
  replies[0]();
  await settle();
  assert.equal(request.mock.callCount(), 2);
  const last = JSON.parse(request.mock.calls[1].arguments[1].body);
  assert.deepEqual([last.body, last.baseRevision], ["second", 2]);
  replies[1]();
  await settle();
  assert.equal(request.mock.callCount(), 2);
  assert.equal(stored.size, 0);
});

test("a failed save on leaving keeps the draft on this device", async (context) => {
  const { screen, stored, edit } = await mountDrafts(context, async () => { throw new Error("offline"); });
  await edit("new");
  screen.hide();
  await settle();
  assert.equal(stored.size, 1);
  screen.show();
  await settle();
  assert.equal(screen.current.drafts.a.body, "new");
});

// ログアウト前の確認で、本文が body の下書きだけを破棄する。
function discardOnSignOutReview(body) {
  const draft = listDocumentDrafts("user").drafts.find((item) => item.body === body);
  assert.equal(discardStoredDraft(draft), true);
}

test("a draft discarded on the sign-out review is neither shown nor saved after returning", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let online = false;
  const request = context.mock.fn(async (path, options) => {
    if (!online) { navigator.onLine = false; throw new TypeError("offline"); }
    return saved(options, 2);
  });
  const { screen, stored, edit } = await mountDrafts(context, request);
  await edit("discarded");
  screen.hide();
  await settle();
  discardOnSignOutReview("discarded");
  screen.show();
  await settle();
  assert.deepEqual([screen.current.drafts, screen.current.errors], [{}, {}]);
  online = navigator.onLine = true;
  window.dispatchEvent(new Event("online"));
  await settle();
  context.mock.timers.tick(5000);
  await settle();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(stored.size, 0);
  // 破棄したあとの新しい編集は、これまでどおり保存する。
  await edit("newer");
  context.mock.timers.tick(1000);
  await settle();
  assert.equal(JSON.parse(request.mock.calls[1].arguments[1].body).body, "newer");
});

// 別のタブで下書きを破棄する。notify を false にすると、storage イベントが届く前の状態になる。
function discardInAnotherTab(stored, body, notify = true) {
  const [key] = [...stored].find(([, value]) => JSON.parse(value).draft.body === body);
  discardOnSignOutReview(body);
  if (notify) window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: null }));
}

test("a draft waiting for the connection is dropped once another tab discards it", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let online = false;
  const request = context.mock.fn(async (path, options) => {
    if (!online) { navigator.onLine = false; throw new TypeError("offline"); }
    return saved(options, 2);
  });
  const { screen, stored, edit } = await mountDrafts(context, request);
  await edit("discarded");
  context.mock.timers.tick(1000);
  await settle();
  assert.equal(request.mock.callCount(), 1);
  discardInAnotherTab(stored, "discarded");
  await settle();
  assert.deepEqual([screen.current.drafts, screen.current.errors], [{}, {}]);
  online = navigator.onLine = true;
  window.dispatchEvent(new Event("online"));
  await settle();
  context.mock.timers.tick(5000);
  await settle();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(stored.size, 0);
  // 破棄したあとの新しい編集は、これまでどおり保存する。
  await edit("newer");
  context.mock.timers.tick(1000);
  await settle();
  assert.equal(JSON.parse(request.mock.calls[1].arguments[1].body).body, "newer");
});

test("a draft discarded in another tab is not autosaved even before the notice arrives", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const request = context.mock.fn(async (path, options) => saved(options, 2));
  const { screen, stored, edit } = await mountDrafts(context, request);
  await edit("discarded");
  discardInAnotherTab(stored, "discarded", false);
  context.mock.timers.tick(1000);
  await settle();
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(screen.current.drafts, {});
  assert.equal(stored.size, 0);
});

test("changes to other drafts in another tab keep the draft being edited", async (context) => {
  const { screen, stored, edit } = await mountDrafts(context, async (path, options) => saved(options, 2));
  await edit("mine");
  window.dispatchEvent(Object.assign(new Event("storage"), { key: "artisync:document-draft:user:a/other-tab", newValue: null }));
  await settle();
  assert.equal(screen.current.drafts.a.body, "mine");
  assert.equal(stored.size, 1);
});

test("a save under way is neither retried nor sent on once another tab discards its draft", async (context) => {
  for (const failure of [new TypeError("interrupted"), new DocumentRequestError(404, "moved", { id: "b", name: "B" })]) {
    await context.test(failure.message, async (context) => {
      let reject;
      const request = context.mock.fn(() => new Promise((_, fail) => { reject = () => fail(failure); }));
      const { screen, stored, edit } = await mountDrafts(context, request);
      await edit("discarded");
      void screen.current.save("a");
      await settle();
      discardInAnotherTab(stored, "discarded");
      await settle();
      // 応答を待つ間に書き始めた編集は残す。
      await edit("newer");
      reject();
      await settle();
      assert.equal(request.mock.callCount(), 1);
      assert.equal(screen.current.drafts.a.body, "newer");
      assert.deepEqual([...stored.values()].map((value) => JSON.parse(value).draft.body), ["newer"]);
    });
  }
});

test("a draft rejected by the server is not written back after being discarded", async (context) => {
  const { screen, stored, edit } = await mountDrafts(context, async () => { throw new DocumentRequestError(400, "rejected"); });
  await edit("discarded");
  screen.hide();
  await settle();
  discardOnSignOutReview("discarded");
  screen.show();
  await settle();
  assert.deepEqual([screen.current.drafts, screen.current.errors], [{}, {}]);
  assert.equal(stored.size, 0);
});

test("an edit typed during a save is not sent once it is discarded after leaving", async (context) => {
  let reply;
  const request = context.mock.fn((path, options) => new Promise((resolve) => { reply = () => resolve(saved(options, 2)); }));
  const { screen, stored, edit } = await mountDrafts(context, request);
  await edit("first");
  void screen.current.save("a");
  await settle();
  await edit("discarded");
  screen.hide();
  discardOnSignOutReview("discarded");
  reply();
  await settle();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(stored.size, 0);
  screen.show();
  await settle();
  assert.deepEqual(screen.current.drafts, {});
  assert.equal(stored.size, 0);
});

test("a discarded draft is not sent on to the project its document moved to", async (context) => {
  let reject;
  const request = () => new Promise((_, fail) => { reject = () => fail(new DocumentRequestError(404, "moved", { id: "b", name: "B" })); });
  const { screen, stored, edit } = await mountDrafts(context, request);
  await edit("discarded");
  screen.hide();
  await settle();
  discardOnSignOutReview("discarded");
  reject();
  await settle();
  assert.equal(stored.size, 0);
  screen.show();
  await settle();
  assert.deepEqual([screen.current.drafts, screen.current.moves], [{}, {}]);
});

test("a conflict that arrives after its draft was discarded leaves nothing to resolve", async (context) => {
  let reply;
  const { screen, edit } = await mountDrafts(context, () => new Promise((resolve) => { reply = resolve; }));
  await edit("discarded");
  screen.hide();
  await settle();
  discardOnSignOutReview("discarded");
  screen.show();
  await settle();
  reply({ status: 409, data: { id: "a", title: "Title", body: "theirs", revision: 2 } });
  await settle();
  assert.deepEqual([screen.current.drafts, screen.current.conflicts], [{}, {}]);
});

test("discarding a restored draft keeps the record it was restored from", async (context) => {
  let screen;
  context.after(() => screen?.hide());
  const stored = browser(context);
  const key = "artisync:document-draft:user:a/other-tab";
  stored.set(key, JSON.stringify({ draft: { title: "Title", body: "source", revision: 1 }, changedAt: 1, path: "/w/team/p/a/documents" }));
  const entry = { id: "a", title: "Title", body: "old", revision: 1, folderId: null, position: 0 };
  const entries = [entry], locked = new Set(), update = () => {};
  screen = mount(() => useDocumentDrafts(async () => { throw new Error("offline"); }, "user", "/w/team/p/a/documents", "a", locked, update, entries,
    { readOnly: false, locate: noMove }));
  await settle();
  screen.current.recover("a", screen.current.recoveryOptions.a[0], 1);
  await settle();
  screen.current.change(entry, { title: "Title", body: "edited" });
  await settle();
  screen.hide();
  await settle();
  discardOnSignOutReview("edited");
  screen.show();
  await settle();
  assert.deepEqual(screen.current.drafts, {});
  assert.deepEqual([...stored.keys()], [key]);
  assert.deepEqual(screen.current.recoveryOptions.a.map((record) => record.key), [key]);
});

test("a draft left by another tab counts as stored until it is discarded", async (context) => {
  let screen;
  context.after(() => screen?.hide());
  const stored = browser(context);
  const key = "artisync:document-draft:user:a/other-tab";
  stored.set(key, "broken");
  assert.equal(hasStoredDocumentDraft("user", ["a"]), false);
  stored.set(key, JSON.stringify({ draft: { title: "Title", body: "new", revision: 1 }, changedAt: 1, path: "/w/team/p/a/documents" }));
  assert.equal(hasStoredDocumentDraft("user", ["b", "a"]), true);
  assert.equal(hasStoredDocumentDraft("user", ["b"]), false);
  assert.equal(hasStoredDocumentDraft("someone", ["a"]), false);
  const entry = { id: "a", title: "Title", body: "old", revision: 1, folderId: null, position: 0 };
  const entries = [entry], locked = new Set(), update = () => {};
  screen = mount(() => useDocumentDrafts(async () => {}, "user", "/w/team/p/a/documents", "a", locked, update, entries,
    { readOnly: false, locate: noMove }));
  await settle();
  const [record] = screen.current.recoveryOptions.a;
  assert.equal(record.draft.body, "new");
  screen.current.removeRecovery("a", record);
  assert.equal(hasStoredDocumentDraft("user", ["a"]), false);
});

test("a locked document accepts neither edits nor saves until it is unlocked", async (context) => {
  const request = context.mock.fn(async (path, options) => saved(options, 2));
  const { screen, state, edit } = await mountDrafts(context, request, new Set(["a"]));
  await edit("new");
  assert.deepEqual(screen.current.drafts, {});
  state.locked = new Set();
  screen.render();
  await edit("new");
  assert.equal(screen.current.drafts.a.body, "new");
});

test("a draft becomes a recovery record once the editor is demoted to read only", async (context) => {
  const request = context.mock.fn(async () => { throw new DocumentRequestError(403, "forbidden"); });
  const { screen, stored, state, edit } = await mountDrafts(context, request);
  await edit("new");
  await screen.current.save("a");
  await settle();
  assert.equal(screen.current.errors.a, "forbidden");
  screen.hide();
  state.readOnly = true;
  screen.show();
  await settle();
  assert.deepEqual([screen.current.drafts, screen.current.errors], [{}, {}]);
  assert.equal(stored.size, 1);
  const [record, ...others] = screen.current.recoveryOptions.a;
  assert.equal(record.draft.body, "new");
  assert.equal(others.length, 0);
  // 編集できる権限に戻って書いた下書きは、移した記録と別に保存する。
  state.readOnly = false;
  screen.render();
  await edit("newer");
  assert.equal(stored.size, 2);
  assert.equal(JSON.parse(stored.get(record.key)).draft.body, "new");
  screen.current.removeRecovery("a", record);
  await settle();
  assert.equal(stored.has(record.key), false);
  assert.deepEqual(screen.current.recoveryOptions.a, []);
});

test("a save refused after a demotion reloads the page and sets the draft aside", async (context) => {
  const { screen, stored, state, edit } = await mountDrafts(context, createDocumentRequest("/api/documents"));
  const reply = { status: 403, body: { error: "この操作を行う権限がありません。" } };
  context.mock.method(globalThis, "fetch", async () => Response.json(reply.body, { status: reply.status }));
  // ページを読み直すと、今のロールで決まる readOnly が渡される。
  const refresh = context.mock.method(router, "refresh", () => { state.readOnly = true; screen.render(); });
  const access = mount(() => useDocumentAccessRefresh());
  await edit("new");
  await screen.current.save("a");
  await settle();
  assert.equal(refresh.mock.callCount(), 1);
  assert.deepEqual([screen.current.drafts, screen.current.errors], [{}, {}]);
  assert.equal(screen.current.recoveryOptions.a[0].draft.body, "new");
  assert.equal(stored.size, 1);
  // 権限以外の失敗では読み直さない。
  state.readOnly = false;
  screen.render();
  Object.assign(reply, { status: 400, body: { error: "rejected" } });
  await edit("newer");
  await screen.current.save("a");
  await settle();
  assert.equal(screen.current.errors.a, "rejected");
  assert.equal(refresh.mock.callCount(), 1);
  // 画面を離れたあとは、別の画面を読み直さない。
  access.hide();
  reply.status = 403;
  await screen.current.save("a");
  await settle();
  assert.equal(refresh.mock.callCount(), 1);
});

test("a save follows a document moved to another project", async (context) => {
  const project = { id: "b", name: "B" };
  const request = context.mock.fn(async () => { throw new DocumentRequestError(404, "moved", project); });
  let stored;
  const paths = [];
  const movedRequest = context.mock.fn(async (path, options) => {
    paths.push(...[...stored.values()].map((value) => JSON.parse(value).path));
    return saved(options, 2);
  });
  const locate = (id) => ({ request: movedRequest, path: `/w/team/p/${id}/documents` });
  const mounted = await mountDrafts(context, request, new Set(), locate);
  const { screen, edit } = mounted;
  stored = mounted.stored;
  await edit("new");
  await screen.current.save("a");
  await settle();
  const sent = (mock) => JSON.parse(mock.mock.calls[0].arguments[1].body);
  assert.deepEqual(sent(movedRequest), sent(request));
  assert.deepEqual(paths, ["/w/team/p/b/documents"]);
  assert.deepEqual([screen.current.drafts, screen.current.moves], [{}, { a: { title: "Title", project } }]);
  assert.equal(stored.size, 0);
  await edit("again");
  await screen.current.save("a");
  assert.deepEqual([request.mock.callCount(), movedRequest.mock.callCount()], [1, 2]);
});

test("a document that keeps moving stops being followed and keeps its draft", async (context) => {
  const request = context.mock.fn(async () => { throw new DocumentRequestError(404, "moved", { id: "b", name: "B" }); });
  const { screen, stored, edit } = await mountDrafts(context, request, new Set(), () => ({ request, path: "/w/team/p/b/documents" }));
  await edit("new");
  await screen.current.save("a");
  await settle();
  assert.equal(request.mock.callCount(), 4);
  assert.equal(screen.current.errors.a, "moved");
  assert.equal(stored.size, 1);
});

// 別の人が文書をプロジェクト b へ移し、移動先への保存が reply の結果になった画面。
async function mountMoved(context, reply) {
  const project = { id: "b", name: "B" };
  const request = async () => { throw new DocumentRequestError(404, "moved", project); };
  const movedRequest = context.mock.fn(reply);
  const mounted = await mountDrafts(context, request, new Set(), () => ({ request: movedRequest, path: "/w/team/p/b/documents" }));
  await mounted.edit("mine");
  await mounted.screen.current.save("a");
  await settle();
  const leaveList = async () => { mounted.state.entries = []; mounted.screen.render(); await settle(); };
  return { ...mounted, movedRequest, leaveList };
}
const conflict = async () => ({ status: 409, data: { id: "a", title: "Title", body: "theirs", revision: 2 } });

test("a conflict after a move becomes a recovery record once the document leaves the list", async (context) => {
  const { screen, stored, state, edit, leaveList } = await mountMoved(context, conflict);
  // 一覧に残っている間は、この画面で競合を解決できる。
  assert.equal(screen.current.drafts.a.body, "mine");
  assert.equal(screen.current.conflicts.a.body, "theirs");
  const entries = state.entries;
  await leaveList();
  assert.deepEqual([screen.current.drafts, screen.current.conflicts, screen.current.errors], [{}, {}, {}]);
  const { record } = screen.current.moves.a;
  assert.equal(record.draft.body, "mine");
  assert.deepEqual([...stored], [[record.key, record.value]]);
  assert.equal(JSON.parse(record.value).path, "/w/team/p/b/documents");
  // 元のプロジェクトへ戻された文書でも復旧でき、新しい編集で記録を上書きしない。
  state.entries = entries;
  screen.render();
  await settle();
  assert.deepEqual(screen.current.recoveryOptions.a.map(({ key }) => key), [record.key]);
  await edit("newer");
  assert.equal(stored.size, 2);
  assert.equal(stored.get(record.key), record.value);
});

test("a rejected save after a move is set aside and forgotten once resolved elsewhere", async (context) => {
  const { screen, stored, leaveList } = await mountMoved(context, async () => { throw new DocumentRequestError(400, "rejected"); });
  await leaveList();
  assert.deepEqual([screen.current.drafts, screen.current.errors], [{}, {}]);
  assert.equal(stored.size, 1);
  screen.hide();
  screen.show();
  await settle();
  assert.ok(screen.current.moves.a.record);
  stored.clear();
  window.dispatchEvent(new Event("storage"));
  await settle();
  assert.deepEqual(screen.current.moves, {});
  assert.deepEqual(screen.current.recoveryOptions.a, []);
});

test("a moved draft resolved in its new project leaves nothing behind on return", async (context) => {
  const { screen, stored, leaveList } = await mountMoved(context, conflict);
  screen.hide();
  stored.clear();
  screen.show();
  await leaveList();
  assert.deepEqual([screen.current.drafts, screen.current.conflicts, screen.current.moves], [{}, {}, {}]);
  assert.equal(stored.size, 0);
});

test("a moved draft interrupted offline waits for the connection instead of being set aside", async (context) => {
  let online = false;
  const { screen, leaveList, movedRequest } = await mountMoved(context, async (path, options) => {
    if (!online) { navigator.onLine = false; throw new TypeError("offline"); }
    return saved(options, 2);
  });
  await leaveList();
  assert.equal(screen.current.drafts.a.body, "mine");
  online = navigator.onLine = true;
  window.dispatchEvent(new Event("online"));
  await settle();
  await screen.current.save("a");
  await settle();
  assert.equal(movedRequest.mock.callCount(), 2);
  assert.deepEqual(screen.current.drafts, {});
  assert.equal(screen.current.moves.a.record, undefined);
});

// 別の人が文書を削除し、保存が 404 で止まった画面。
async function mountDeleted(context) {
  const request = context.mock.fn(async () => { throw new DocumentRequestError(404, "missing"); });
  const mounted = await mountDrafts(context, request);
  await mounted.edit("mine");
  await mounted.screen.current.save("a");
  await settle();
  const { state, screen } = mounted;
  const entries = state.entries;
  const setEntries = async (next) => { state.entries = next; screen.render(); await settle(); };
  return { ...mounted, request, leaveList: () => setEntries([]), restore: () => setEntries(entries) };
}

test("a draft of a document deleted by someone else stays readable and recoverable", async (context) => {
  const { screen, stored, request, leaveList, restore } = await mountDeleted(context);
  // 一覧に残っている間は、編集中の内容をそのまま表示する。
  assert.equal(screen.current.drafts.a.body, "mine");
  await leaveList();
  assert.deepEqual([screen.current.drafts, screen.current.errors, screen.current.moves], [{}, {}, {}]);
  const [record, ...others] = screen.current.recoveryOptions.a;
  assert.equal(record.draft.body, "mine");
  assert.equal(others.length, 0);
  assert.deepEqual([...stored], [[record.key, record.value]]);
  await restore();
  assert.deepEqual(screen.current.recoveryOptions.a.map(({ key }) => key), [record.key]);
  request.mock.mockImplementation(async (path, options) => saved(options, 2));
  screen.current.recover("a", record, 1);
  await settle();
  await screen.current.save("a");
  await settle();
  assert.equal(JSON.parse(request.mock.calls.at(-1).arguments[1].body).body, "mine");
  assert.deepEqual(screen.current.drafts, {});
  assert.equal(stored.size, 0);
});

test("a kept draft of a deleted document disappears once another tab discards it", async (context) => {
  const { screen, stored, leaveList } = await mountDeleted(context);
  await leaveList();
  assert.equal(screen.current.recoveryOptions.a.length, 1);
  stored.clear();
  window.dispatchEvent(new Event("storage"));
  await settle();
  assert.deepEqual(screen.current.recoveryOptions.a, []);
});

test("opening a project finds drafts of its missing documents but not those of other projects", async (context) => {
  let screen;
  context.after(() => screen?.hide());
  const stored = browser(context);
  const keep = (id, project) => stored.set(`artisync:document-draft:user:${id}/tab`, JSON.stringify({
    draft: { title: id, body: "kept", revision: 1 }, changedAt: 1, path: `/w/team/p/${project}/documents`,
  }));
  keep("deleted", "a");
  keep("elsewhere", "b");
  const entries = [], locked = new Set(), update = () => {};
  screen = mount(() => useDocumentDrafts(async () => {}, "user", "/w/team/p/a/documents", "", locked, update, entries,
    { readOnly: false, locate: noMove }));
  await settle();
  assert.deepEqual(Object.keys(screen.current.recoveryOptions), ["deleted"]);
  const [record] = screen.current.recoveryOptions.deleted;
  assert.equal(record.draft.body, "kept");
  screen.current.removeRecovery("deleted", record);
  await settle();
  assert.deepEqual(screen.current.recoveryOptions.deleted, []);
  assert.deepEqual([...stored.keys()], ["artisync:document-draft:user:elsewhere/tab"]);
});

test("returning to the screen refreshes the list but the first visit does not", async (context) => {
  let screen;
  context.after(() => screen?.hide());
  browser(context);
  const data = { folders: [], entries: [{ id: "new" }] };
  const request = context.mock.fn(async () => ({ status: 200, data }));
  const apply = context.mock.fn();
  screen = mount(() => useDocumentListSync(request, apply));
  await settle();
  assert.equal(request.mock.callCount(), 0);
  screen.hide();
  screen.show();
  await settle();
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(apply.mock.calls[0].arguments.slice(0, 2), [data.folders, data.entries]);
});
