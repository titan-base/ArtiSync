import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { Hono } from "hono";
import { DocumentRequestError, requestDocuments } from "../src/features/documents/api/documents-api.ts";

const src = new URL("../src/", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(src.href) && specifier.startsWith(".")) {
      return nextResolve(specifier + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});
const { createDocumentRoutes } = await import("../src/server/presentation/routes/documents.ts");
hooks.deregister();

const id = "b0fae922-900b-4f3a-8bc9-3bd7529aa2e1";
const origin = "http://localhost:3000";
const path = "/api/documents";

test("document contents accept a wrapped Request with Content-Length", async () => {
  const contents = [{ id, body: "Document body" }];
  const app = new Hono().route(path, createDocumentRoutes({
    loadContents: async (owner, ids) => {
      assert.equal(owner, "owner");
      assert.deepEqual(ids, [id]);
      return contents;
    },
  }, async () => "owner"));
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

function testRoutes(service = {}) {
  const app = new Hono().route(path, createDocumentRoutes(service, async () => "owner"));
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

test("configured auth origin is the only accepted explicit Origin", async (context) => {
  const authOrigin = "https://auth.example";
  const previous = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = authOrigin + "/auth";
  context.after(() => {
    if (previous === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = previous;
  });
  const request = testRoutes({ deleteDocument: async () => true });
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

test("oversized JSON is rejected before parsing with or without Content-Length", async () => {
  const request = testRoutes();
  const body = "x".repeat(1024 * 1024 + 1);
  for (const length of [{}, { "Content-Length": String(body.length) }, { "Content-Length": "1" }]) {
    const response = await request("/contents", {
      method: "POST", headers: { "Content-Type": "application/json", ...length }, body,
    });
    assert.equal(response.status, 413);
    assert.equal(typeof (await response.json()).error, "string");
  }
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
