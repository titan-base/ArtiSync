import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();
const { createDocumentRequest, DocumentRequestError, documentChangesChannel, documentChangesTabId } = await import("../src/features/documents/api/documents-api.ts");
const { createDocumentService } = await import("../src/server/application/documents/documents.ts");
const { createDocumentRoutes } = await import("../src/server/presentation/routes/documents.ts");
// Exercise the repository's Drizzle queries without connecting to a developer database.
const fixture = "data:text/javascript,export const db = {}";
const databaseHook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "@/db" ? { url: fixture, shortCircuit: true } : next(specifier, context);
  },
});
const { documentRepository } = await import("../src/server/infrastructure/documents/documents.ts");
const { db } = await import(fixture);
databaseHook.deregister();
hooks.deregister();
const requestDocuments = createDocumentRequest("/api/documents");

test("folders and documents retain insertion order after listing and restoration", async (context) => {
  const sqlite = new DatabaseSync(":memory:");
  context.after(() => sqlite.close());
  sqlite.exec(`
    create table organization (id text);
    create table projects (id text, workspace_id text, name text);
    insert into projects values ('project', 'workspace', 'Project'), ('other', 'workspace', 'Other project');
    create table document_folders (id integer primary key, workspace_id text, project_id text, parent_id integer, name text, position integer);
    create table documents (id integer primary key, workspace_id text, project_id text, folder_id integer, title text,
      body text, revision integer, updated_by text, position integer, deleted_at text);
  `);
  // SQLite uses NULL for generated integer IDs and lacks PostgreSQL row locks.
  const tx = drizzle(async (sql, params) => {
    const statement = sqlite.prepare(sql.replace(/ for no key update/i, "").replace(/\bdefault\b/gi, "null")
      .replace(/\$\d+/g, "?"));
    statement.setReturnArrays(true);
    return { rows: statement.all(...params) };
  });
  db.transaction = (work) => work(tx);
  const names = ["Z", "A", "B"];
  const scope = { workspaceId: "workspace", projectId: "project", userId: "owner" };
  const other = { ...scope, projectId: "other" };
  const folders = [];
  for (const name of names) folders.push(await documentRepository.createFolder(scope, null, name));
  const parent = folders[0].id;
  for (const name of names) {
    await documentRepository.createFolder(scope, parent, name);
    await documentRepository.transaction(scope, (work) => work.insertDocument(parent, name));
  }
  // 別のプロジェクトの文書とは、並び順も一覧も混ざらない。
  await documentRepository.transaction(other, (work) => work.insertDocument(null, "Other"));
  const list = await documentRepository.list(scope);
  const expected = names.map((name, index) => [name, index]);
  for (const id of [null, parent]) {
    assert.deepEqual(list.folders.filter((item) => item.parentId === id).map((item) => [item.name, item.position]), expected);
  }
  assert.deepEqual(list.entries.map((item) => [item.title, item.position]), expected);
  assert.deepEqual((await documentRepository.list(other)).entries.map((item) => [item.title, item.position]), [["Other", 0]]);
  // 移動先を返すのは、同じワークスペースの別のプロジェクトにある、削除されていない文書だけ。
  const { id: movedId } = (await documentRepository.list(other)).entries[0];
  const findMoved = (from, id) => documentRepository.transaction(from, (work) => work.findMovedProject(id));
  assert.deepEqual(await findMoved(scope, movedId), { id: "other", name: "Other project" });
  assert.equal(await findMoved(other, movedId), undefined);
  assert.equal(await findMoved({ ...scope, workspaceId: "stranger" }, movedId), undefined);
  sqlite.prepare("update documents set deleted_at = 'deleted' where id = ?").run(movedId);
  assert.equal(await findMoved(scope, movedId), undefined);
  sqlite.prepare("update documents set deleted_at = 'deleted' where id = ?").run(list.entries[0].id);
  const restored = await documentRepository.transaction(scope, (work) => work.markRestored(list.entries[0].id));
  assert.equal(restored.position, 0);
});

const id = "b0fae922-900b-4f3a-8bc9-3bd7529aa2e1";
const origin = "http://localhost:3000";
const path = "/api/workspaces/team/projects/project/documents";
const target = { userId: "owner", slug: "team", projectId: "project" };

test("document contents accept a wrapped Request with Content-Length", async () => {
  const contents = [{ id, body: "Document body" }];
  const app = createTestApp({
    loadContents: async (owner, ids) => {
      assert.deepEqual(owner, target);
      assert.deepEqual(ids, [id]);
      return contents;
    },
  });
  const body = JSON.stringify({ ids: [id] });
  const request = new Request(origin + path + "/contents", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) },
    body,
  });
  // Next.js can expose Request properties through a proxy without native private fields.
  const wrappedRequest = new Proxy(request, {
    get: (target, property) => Reflect.get(target, property, target),
  });
  const response = await app.fetch(wrappedRequest);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), contents);
});

function createTestApp(service, authUrl) {
  const previous = process.env.BETTER_AUTH_URL;
  if (authUrl === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = authUrl;
  try {
    return new Hono().route("/api/workspaces/:slug/projects/:projectId/documents",
      createDocumentRoutes(service, async () => ({ id: "owner", email: "owner@example.com", emailVerified: true })));
  } finally {
    if (previous === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = previous;
  }
}

function testRoutes(service = {}, authUrl) {
  const app = createTestApp(service, authUrl);
  return (endpoint, options) => app.request(origin + path + endpoint, options);
}

test("document routes reject cross-origin mutations and accept same-origin JSON", async () => {
  const request = testRoutes({ loadContents: async () => [] });
  for (const contentType of ["text/plain", "application/json"]) {
    const response = await request("/contents", {
      method: "POST", headers: { Origin: "https://other.example", "Content-Type": contentType },
      body: JSON.stringify({ ids: [id] }),
    });
    assert.equal(response.status, 403);
  }
  const response = await request("/contents", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ ids: [id] }),
  });
  assert.equal(response.status, 200);
});

test("document routes validate Sec-Fetch-Site when Origin is absent", async () => {
  const request = testRoutes({ loadContents: async () => [] });
  for (const [site, expectedStatus] of [
    ["cross-site", 403], ["same-site", 403], ["same-origin", 200], ["none", 200],
  ]) {
    const response = await request("/contents", {
      method: "POST", headers: { "Sec-Fetch-Site": site, "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [id] }),
    });
    assert.equal(response.status, expectedStatus, site);
  }
});

test("configured auth origin is the only accepted explicit Origin", async () => {
  const authOrigin = "https://auth.example";
  const request = testRoutes({ deleteDocument: async () => true }, authOrigin + "/auth");
  const denied = await request("/" + id, { method: "DELETE", headers: { Origin: origin, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(denied.status, 403);
  assert.equal(typeof (await denied.json()).error, "string");
  const allowed = await request("/" + id, { method: "DELETE", headers: { Origin: authOrigin } });
  assert.equal(allowed.status, 200);
});

test("DELETE accepts safe or absent fetch metadata and rejects other sites with JSON", async () => {
  const request = testRoutes({ deleteDocument: async () => true });
  for (const [site, status] of [[undefined, 200], ["none", 200], ["same-origin", 200], ["cross-site", 403], ["same-site", 403]]) {
    const headers = site ? { "Sec-Fetch-Site": site } : {};
    const response = await request("/" + id, { method: "DELETE", headers });
    assert.equal(response.status, status, site);
    const payload = await response.json();
    if (status === 403) assert.equal(typeof payload.error, "string");
    else assert.deepEqual(payload, { deleted: true });
  }
});

test("JSON routes reject non-JSON requests including an empty trash restore", async () => {
  const request = testRoutes({ deleteDocument: async () => true });
  for (const endpoint of ["/contents", "/trash/" + id]) {
    const response = await request(endpoint, {
      method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" },
    });
    assert.equal(response.status, 415);
    assert.equal(typeof (await response.json()).error, "string");
  }
  const response = await request("/" + id, { method: "DELETE", headers: { Origin: origin } });
  assert.equal(response.status, 200);
});

test("malformed JSON is the client's mistake while an unexpected failure is a server error", async (context) => {
  const log = context.mock.method(console, "error", () => {});
  const request = testRoutes({ loadContents: async () => { throw new Error("database is down"); } });
  const post = (body) => request("/contents", { method: "POST", headers: { "Content-Type": "application/json" }, body });
  const malformed = await post("{bad");
  assert.equal(malformed.status, 400);
  assert.equal(typeof (await malformed.json()).error, "string");
  assert.equal(log.mock.callCount(), 0);
  assert.equal((await post(JSON.stringify({ ids: [id] }))).status, 500);
  assert.equal(log.mock.callCount(), 1);
});

test("oversized JSON is rejected before parsing with or without Content-Length", async () => {
  const request = testRoutes();
  const body = "x".repeat(2 * 1024 * 1024 + 1);
  for (const length of [{}, { "Content-Length": String(body.length) }, { "Content-Length": "1" }]) {
    const response = await request("/contents", {
      method: "POST", headers: { "Content-Type": "application/json", ...length }, body,
    });
    assert.equal(response.status, 413);
    assert.equal(typeof (await response.json()).error, "string");
  }
});

test("the document list is served without a trailing slash", async () => {
  const list = { folders: [], entries: [] };
  const response = await testRoutes({ list: async () => list })("");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), list);
});

test("saving accepts a 512 KiB body even when JSON escaping doubles its size", async () => {
  const body = "\\".repeat(512 * 1024);
  const content = { title: "Escaped content", body };
  const request = testRoutes({ save: async (owner, documentId, revision, requestId, saved) => {
    assert.deepEqual([owner, documentId, revision, requestId, saved], [target, id, 1, id, content]);
    return { status: "saved", entry: { id, ...saved, revision: 2 } };
  } });
  const save = (body) => request("/" + id, {
    method: "PUT", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ ...content, body, baseRevision: 1, requestId: id }),
  });
  const response = await save(body);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id, ...content, revision: 2 });
  assert.equal((await save(body + "x")).status, 400);
});

test("saving a moved document tells the client where it went", async (context) => {
  const project = { id: "other", name: "Other project" };
  const service = createDocumentService({
    transaction: async (_scope, work) => work({ lockDocument: async () => undefined, findMovedProject: async () => project }),
  }, { edit: async () => ({ workspace: { id: "workspace" } }) }, { find: async () => ({ id: "project" }) });
  const request = testRoutes(service);
  context.mock.method(globalThis, "fetch", (_url, options) => request("/" + id, options));
  await assert.rejects(requestDocuments("/" + id, {
    method: "PUT", body: JSON.stringify({ title: "Title", body: "", baseRevision: 1, requestId: id }),
  }), (error) => {
    assert.equal(error.status, 404);
    assert.deepEqual(error.movedTo, project);
    return true;
  });
});

test("saving accepts sixfold JSON escaping but still limits the request stream", async () => {
  const request = testRoutes({ save: async () => ({ status: "saved", entry: { id } }) });
  const put = (body) => request("/" + id, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body,
  });
  const data = { title: "x".repeat(120), body: "\u001b".repeat(512 * 1024), baseRevision: 1, requestId: id };
  assert.equal((await put(JSON.stringify(data))).status, 200);
  assert.equal((await put("x".repeat(3 * 1024 * 1024 + 4097))).status, 413);
});

test("revisions that will be incremented must stay within the integer limit", async () => {
  const maxRevision = 2147483647;
  const status = { status: "saved", entry: { id, revision: maxRevision } };
  const request = testRoutes({
    save: async () => status,
    restoreVersion: async (_owner, _id, revision, source) => {
      assert.equal(revision, maxRevision - 1);
      assert.equal(source, maxRevision);
      return status;
    },
    recordVersion: async () => "saved",
  });
  const send = (endpoint, method, data) => request("/" + id + endpoint, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const save = (baseRevision) => send("", "PUT", { title: "Document", body: "", requestId: id, baseRevision });
  const restore = (revision) => send("/versions/restore", "POST", { revision, source: maxRevision });
  assert.equal((await save(maxRevision - 1)).status, 200);
  assert.equal((await save(maxRevision)).status, 400);
  assert.equal((await restore(maxRevision - 1)).status, 201);
  assert.equal((await restore(maxRevision)).status, 400);
  assert.equal((await send("/versions", "POST", { revision: maxRevision, message: "Saved" })).status, 201);
});

test("non-numeric Content-Length is rejected with JSON", async () => {
  const response = await testRoutes()("/contents", {
    method: "POST", headers: { "Content-Type": "application/json", "Content-Length": "invalid" },
    body: JSON.stringify({ ids: [id] }),
  });
  assert.equal(response.status, 413);
  assert.equal(typeof (await response.json()).error, "string");
});

test("versions return 404 for missing documents and 200 for an empty page", async () => {
  const request = testRoutes({ listVersions: async (_owner, _id, before) => before ? [] : undefined });
  assert.equal((await request("/" + id + "/versions")).status, 404);
  const empty = await request("/" + id + "/versions?before=1");
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { items: [] });
});

test("document requests preserve custom headers and server validation messages", async (context) => {
  const fetch = context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/documents/example");
    assert.equal(options.headers.get("Content-Type"), "application/json");
    assert.equal(options.headers.get("X-Request-Source"), "editor");
    return Response.json({ error: "要求を確認してください。" }, { status: 422 });
  });

  await assert.rejects(requestDocuments("/example", {
    method: "PUT",
    body: "{}",
    headers: new Headers({ "X-Request-Source": "editor" }),
  }), (error) => error instanceof DocumentRequestError &&
    error.status === 422 && error.message === "要求を確認してください。");
  assert.equal(fetch.mock.callCount(), 1);
});

test("successful mutations broadcast the sending tab ID", async (context) => {
  const eventTarget = new EventTarget();
  Object.defineProperty(globalThis, "window", { configurable: true, value: eventTarget });
  context.after(() => { delete globalThis.window; });
  context.mock.method(globalThis, "fetch", async () => Response.json({ id }));
  const postMessage = context.mock.fn();
  const close = context.mock.fn();
  context.mock.method(globalThis, "BroadcastChannel", function (name) {
    assert.equal(name, documentChangesChannel);
    return { postMessage, close };
  });
  await requestDocuments("/" + id, { method: "PUT", body: "{}" });
  await requestDocuments("/contents", { method: "POST", body: "{}" });
  assert.equal(typeof documentChangesTabId, "string");
  assert.deepEqual(postMessage.mock.calls.map(({ arguments: args }) => args), [[documentChangesTabId]]);
  assert.equal(close.mock.callCount(), 1);
});

test("a restricted BroadcastChannel leaves successful document requests intact", async (context) => {
  const data = { id };
  const eventTarget = new EventTarget();
  const dispatch = context.mock.method(eventTarget, "dispatchEvent");
  Object.defineProperty(globalThis, "window", { configurable: true, value: eventTarget });
  context.after(() => { delete globalThis.window; });
  context.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.headers.get("Content-Type"), "application/json");
    assert.equal(options.body, "{}");
    return Response.json(data);
  });
  context.mock.method(globalThis, "BroadcastChannel", function () {
    throw new DOMException("Channel blocked", "SecurityError");
  });
  assert.deepEqual(await requestDocuments("/trash/" + id, { method: "POST", body: "{}" }), { status: 200, data });
  assert.equal(dispatch.mock.callCount(), 1);
});

test("document requests return the current document on conflict", async (context) => {
  const data = { id: "example", title: "新しいタイトル", body: "保存済み本文", revision: 2 };
  context.mock.method(globalThis, "fetch", async () => Response.json(data, { status: 409 }));
  assert.deepEqual(await requestDocuments("/example", { method: "PUT", body: "{}" }), { status: 409, data });
});
