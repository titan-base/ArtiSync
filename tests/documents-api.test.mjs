import assert from "node:assert/strict";
import { test } from "node:test";
import { DocumentRequestError, requestDocuments } from "../src/features/documents/api/documents-api.ts";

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

test("document requests return the current document on conflict", async (context) => {
  const data = { id: "example", title: "新しいタイトル", body: "保存済み本文", revision: 2 };
  context.mock.method(globalThis, "fetch", async () => Response.json(data, { status: 409 }));
  assert.deepEqual(await requestDocuments("/example", { method: "PUT", body: "{}" }), { status: 409, data });
});
