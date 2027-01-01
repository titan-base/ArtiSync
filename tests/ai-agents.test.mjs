import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";
import { Hono } from "hono";
import { createHash, createHmac } from "node:crypto";
const hooks = registerTypeScriptHooks();
const { replace, confidential } = await import("../src/server/domain/ai-agents/types.ts");
const { analyze } = await import("../src/server/application/ai-agents/engine.ts");
const { provider } = await import("../src/server/infrastructure/ai-agents/providers.ts");
const doc = { id: crypto.randomUUID(), revision: 1, title: "test", body: "original" };
const request = { feature: "change", instruction: "add", targetIds: [doc.id], mode: "single", rag: false };
const noop = async () => {};
const { createSessions } = await import("../src/server/application/ai-agents/service.ts");
const { worker } = await import("../src/server/application/ai-agents/worker.ts");
const { github } = await import("../src/server/application/ai-agents/github.ts");
const { createMcpService } = await import("../src/server/application/ai-agents/mcp.ts");
const { createMcp } = await import("../src/server/presentation/routes/mcp.ts");
const { TransportFailure, InvalidOutput } = await import("../src/server/domain/ai-agents/types.ts");
function configure(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

test("OAuth 探索用の3つの GET が元の URL から Hono のメタデータとミドルウェアに到達する", async (t) => {
  const origin = "https://artisync.example";
  configure(t, { BETTER_AUTH_URL: origin, MCP_CLIENT_ID: "fixture", MCP_REDIRECT_URI: origin + "/callback" });
  const app = new Hono().basePath("/api").route("/mcp", createMcp({}, noop));
  const fixture = "data:text/javascript,export const app={}";
  const hook = registerHooks({
    resolve(specifier, context, next) {
      return specifier === "@/server/bootstrap" ? { url: fixture, shortCircuit: true } : next(specifier, context);
    },
  });
  t.after(() => hook.deregister());
  (await import(fixture)).app.fetch = app.fetch.bind(app);
  for (const path of ["oauth-authorization-server", "oauth-protected-resource/api/mcp", "oauth-protected-resource"]) {
    const { GET } = await import("../src/app/.well-known/" + path + "/route.ts");
    const url = origin + "/.well-known/" + path;
    const res = await GET(new Request(url));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    const json = await res.json();
    if (path === "oauth-authorization-server") {
      assert.equal(json.issuer, origin);
      assert.equal(json.authorization_endpoint, origin + "/api/mcp/authorize");
      assert.equal(json.token_endpoint, origin + "/api/mcp/token");
    } else {
      assert.equal(json.resource, origin + "/api/mcp");
      assert.deepEqual(json.authorization_servers, [origin]);
    }
    assert.equal((await GET(new Request(url, { headers: { Origin: "https://untrusted.example" } }))).status, 403);
  }
});

for (const name of ["gemini", "groq"]) {
  test(name + " の読み取りスキーマ、出力枠、HTTPエラー分類と再試行", async (t) => {
    const prefix = name.toUpperCase();
    configure(t, {
      AI_MAX_OUTPUT_TOKENS: "",
      ...Object.fromEntries(
        Object.entries({
          API_KEY: "secret-test-key",
          FREE_CONFIRMED: "true",
          MODELS: "fixture",
          RPM: 20,
          TPM: 200000,
          DAILY: 100,
        }).map(([key, value]) => [prefix + "_" + key, String(value)]),
      ),
    });
    const run = { ...mockRun({ instruction: "更新内容を要約" }), provider: name, model: "fixture" };
    const sent = [];
    const replies = [];
    const answer = { answer: "ok", citations: [{ id: doc.id, quote: doc.body }], patch: null, insufficient: false };
    t.mock.method(globalThis, "fetch", async (url, options) => {
      const body = JSON.parse(options.body);
      sent.push({
        schema: body.generationConfig?.responseJsonSchema ?? body.response_format?.json_schema.schema,
        limit: body.generationConfig?.maxOutputTokens ?? body.max_completion_tokens,
      });
      const reply = replies.shift();
      if (reply instanceof Response) return reply;
      const text = JSON.stringify(reply ?? answer);
      return Response.json(
        name === "gemini"
          ? { candidates: [{ content: { parts: [{ text }] } }] }
          : { choices: [{ message: { content: text } }] },
      );
    });
    const call = (role = "writer", allowPatch = false) => provider.generate(run, role, "{}", signal(), allowPatch);
    const error = (status, code) => Response.json({ error: { code, message: "secret-test-key" } }, { status });
    replies.push(error(400, "json_validate_failed"));
    assert.equal((await analyze(run, [doc], provider, signal(), noop, noop, noop)).answer, "ok");
    assert.equal(sent.length, 2);
    assert.equal(sent[0].schema.properties.patch.type, "null");
    assert.equal(sent[0].limit, 4096);
    await call("checker");
    assert.equal(sent.at(-1).schema.properties.patch.type, "null");
    const patch = { before: "a", after: "b", title: "" };
    replies.push({ ...answer, patch }, { ...answer, patch });
    await assert.rejects(call(), InvalidOutput);
    assert.deepEqual((await call("writer", true)).output.patch, patch);
    replies.push({ steps: ["writer"] }, { supported: true });
    await call("planner");
    await call("verifier");
    assert.deepEqual(
      sent.slice(-2).map((r) => r.limit),
      [512, 512],
    );
    process.env.AI_MAX_OUTPUT_TOKENS = "8192";
    await call();
    assert.equal(sent.at(-1).limit, 8192);
    replies.push(error(401), error(403), error(400, "output_truncated"), error(400, "invalid_argument"));
    await assert.rejects(call(), { message: "認証失敗" });
    await assert.rejects(call(), { message: "権限または利用条件エラー（無料枠対象外など）" });
    await assert.rejects(call(), InvalidOutput);
    await assert.rejects(call(), { message: "接続先エラー 400" });
  });
}
const signal = () => new AbortController().signal;
function mockRun(job = {}, count = 0) {
  return {
    provider: "mock",
    model: "local-v1",
    request: { ...request, feature: "summary", ...job },
    metrics: Array(count).fill({}),
  };
}
test("複数担当の予約総額と試行ごとの見積もりに同じロール別上限を使う", async (t) => {
  configure(t, { AI_MAX_OUTPUT_TOKENS: "" });
  const row = { ...mockRun({ mode: "multi" }), id: "r", project_id: "p", actor: "u", lease_version: 1 };
  const estimates = [];
  let reserved;
  const repo = {
    lockQueue: noop,
    recover: noop,
    expireRuns: noop,
    settle: noop,
    nextRun: async () => [row],
    access: async () => ({ settings: { daily: 10 } }),
    usage: async () => [{ rpm: 0, tpm: 0, daily: 0 }],
    projectCount: async () => [{ n: 0 }],
    reserve: async (id, name, bucket, calls, tokens) => {
      reserved = { calls, tokens };
    },
    claim: async () => [row],
    fence: noop,
    documents: () => ({ get: async () => doc }),
    reservation: async () => [reserved],
    beginCall: async (id, lease, metric) => estimates.push(JSON.parse(metric)[0]),
    finishCall: noop,
    complete: noop,
    fail: async () => assert.fail("予算内の実行に失敗"),
  };
  const calls = [];
  const fake = {
    ...provider,
    generate: async (...args) => {
      const [, role, data] = args;
      calls.push({ role, input: Math.max(data.length, Math.ceil(Buffer.byteLength(data) / 3)) + 1024 });
      return provider.generate(...args);
    },
  };
  await worker({
    provider: fake,
    transaction: (fn) => fn(repo),
    limits: () => ({ bucket: "test", rpm: 10, tpm: 300000, daily: 20 }),
  }).work();
  assert.deepEqual(reserved, { calls: 5, tokens: 5 * (32000 + 1024) + 512 * 2 + 4096 * 3 });
  assert.deepEqual(
    calls.map((c) => c.role),
    ["planner", "writer", "verifier"],
  );
  assert.deepEqual(
    estimates.map((m, i) => m.estimate - calls[i].input),
    [512, 4096, 512],
  );
});
test("日本語4千字を複数回送信でき、96KBを超えた単一入力は拒否する", async () => {
  const initial = Object.freeze([{ ...doc, body: "あ".repeat(4000) }]);
  const run = mockRun({ mode: "multi" });
  const roles = [];
  const result = await analyze(run, initial, provider, signal(), async (r) => roles.push(r), noop, noop);
  assert.equal(result.insufficient, false);
  assert.deepEqual(roles, ["planner", "writer", "verifier"]);
  await assert.rejects(analyze(run, [{ ...doc, body: "あ".repeat(32001) }], provider, signal(), noop, noop, noop), {
    status: 422,
  });
  const extra = { ...doc, id: crypto.randomUUID() };
  const compared = await analyze(
    mockRun({ feature: "compare", rag: true }),
    initial,
    provider,
    signal(),
    noop,
    noop,
    async () => [extra],
  );
  assert.equal(compared.insufficient, false);
  assert.equal(initial.length, 1);
});
test("再開済みの実行は計画を短縮し、最後の検証枠を使い切らない", async () => {
  const calls = [];
  const fake = {
    generate: async (...args) => {
      calls.push(args[1]);
      if (args[1] === "planner") return { output: { steps: ["writer", "writer", "writer"] } };
      return provider.generate(...args);
    },
  };
  await analyze(mockRun({ mode: "multi" }, 2), [doc], fake, signal(), noop, noop, noop);
  assert.deepEqual(calls, ["planner", "writer", "verifier"]);
  calls.length = 0;
  await assert.rejects(analyze(mockRun({ mode: "multi" }, 3), [doc], fake, signal(), noop, noop, noop), {
    status: 422,
  });
  assert.deepEqual(calls, []);
});
for (const [failure, expected] of [
  [new TransportFailure(), "transport"],
  [new InvalidOutput(), "invalid_output"],
]) {
  test(expected + " の後に再試行が成功しても全予約が一度ずつ確定する", async () => {
    const entries = [];
    let records = 0;
    const reserve = async () => {
      assert.equal(entries.length, records);
      entries.push({ pending: true });
    };
    const record = async (metric) => {
      assert.equal(entries.at(-1).pending, true);
      entries[entries.length - 1] = metric;
      records++;
    };
    const fake = {
      generate: async (...args) => {
        if (entries.length === 1) throw failure;
        return provider.generate(...args);
      },
    };
    const result = await analyze(mockRun(), [doc], fake, signal(), reserve, record, noop);
    assert.equal(result.insufficient, false);
    assert.equal(entries.length, 2);
    assert.equal(records, entries.length);
    assert.ok(entries.every((m) => !m.pending && Number.isFinite(m.ms) && m.ms >= 0));
    assert.equal(entries[0].error, expected);
    assert.equal(entries[0].input, null);
    assert.equal(entries[0].output, null);
    assert.equal(entries[1].error, undefined);
  });
}
test("通信障害は最大3回、形式エラーは1回まで。検証枠は消費しない", async () => {
  for (const [error, count, used] of [
    [new TransportFailure(), 4, 0],
    [new InvalidOutput(), 2, 0],
    [new InvalidOutput(), 1, 3],
  ]) {
    let n = 0;
    await assert.rejects(
      analyze(
        mockRun({ feature: "change" }, used),
        [doc],
        {
          generate: async () => {
            n++;
            throw error;
          },
        },
        signal(),
        noop,
        noop,
        noop,
      ),
    );
    assert.equal(n, count);
  }
});
test("通信切断と503、応答JSON違反から復帰し、認証・利用制限は即停止する", async (t) => {
  const run = { ...mockRun(), provider: "groq", model: "fixture" };
  for (const [key, value] of Object.entries({
    API_KEY: "fixture",
    MODELS: "fixture",
    FREE_CONFIRMED: "true",
    TPM: 200000,
    DAILY: 50,
    RPM: 20,
  }))
    process.env["GROQ_" + key] = String(value);
  const responses = [0, 503, 200, 201, 401, 403, 429];
  t.mock.method(globalThis, "fetch", async () => {
    const status = responses.shift();
    if (!status) throw Error("offline");
    if (status === 201)
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                answer: "ok",
                citations: [{ id: doc.id, quote: "original" }],
                patch: null,
                insufficient: false,
              }),
            },
          },
        ],
      });
    return new Response("invalid", { status });
  });
  assert.equal((await analyze(run, [doc], provider, signal(), noop, noop, noop)).answer, "ok");
  for (let i = 0; i < 3; i++)
    await assert.rejects(analyze(run, [doc], provider, signal(), noop, noop, noop), { status: 503 });
  assert.equal(responses.length, 0);
});
test("別の編集メンバーが作成案を承認すると文書IDを記録し、削除相当の取り消しは拒否する", async () => {
  const s = { actor: "reviewer", projectId: "project", slug: "ws" };
  const proposal = {
    id: "proposal",
    actor: "author",
    document_id: null,
    status: "Pending",
    revision: 0,
    patch: { title: "test", after: "text", before: "" },
  };
  const repo = {
    access: async () => ({ edit: true }),
    proposals: async (id) => (id === s.projectId ? [proposal] : []),
    lockProposal: async () => [proposal],
    documents: () => ({ apply: async () => ({ id: doc.id, revision: 1 }) }),
    updateProposal: async (id, status, patch, document_id) => Object.assign(proposal, { status, document_id }),
    audit: noop,
  };
  const api = createSessions({ transaction: (fn) => fn(repo) })(s);
  assert.deepEqual(await api.proposals(), [proposal]);
  await api.decision(proposal.id, "approve", 0);
  assert.equal(proposal.document_id, doc.id);
  await assert.rejects(api.decision(proposal.id, "undo", 1), { status: 409 });
});
test("送信前の失敗でリース世代が一致した予約だけを即時精算する", async () => {
  const row = { ...mockRun(), id: "r", project_id: "p", actor: "member", lease_version: 1 };
  const settled = [];
  let owned = true;
  const repo = {
    lockQueue: noop,
    recover: noop,
    expireRuns: noop,
    nextRun: async () => [row],
    access: async () => ({ settings: { daily: 10 } }),
    usage: async () => [{ rpm: 0, tpm: 0, daily: 0 }],
    projectCount: async () => [{ n: 0 }],
    reserve: noop,
    claim: async () => [row],
    fence: noop,
    documents: () => ({
      get: async () => {
        throw Error("unavailable");
      },
    }),
    fail: async () => (owned ? [row] : []),
    settle: async (id) => {
      if (id) settled.push(id);
    },
  };
  const { work } = worker({
    provider,
    transaction: (fn) => fn(repo),
    limits: () => ({ bucket: "local", rpm: 10, tpm: 200000, daily: 20 }),
  });
  await work();
  owned = false;
  await work();
  assert.deepEqual(settled, ["r"]);
});
test("Webhook は不完全なPRでも詳細検証より先に署名を拒否する", async () => {
  const { receive } = github({ registrations: () => [{ id: 1, name: "org/repo", secret: "test" }] });
  await assert.rejects(receive('{"repository":{"id":1}}', "invalid", "delivery"), { status: 403 });
});
test("MCP 通知の受理、未知ツールのエラーと認可フォームの一回限りのCSRF検証", async () => {
  const origin = "https://example.org";
  Object.assign(process.env, {
    BETTER_AUTH_URL: origin,
    MCP_CLIENT_ID: "fixture",
    MCP_REDIRECT_URI: origin + "/callback",
  });
  const project = { id: crypto.randomUUID(), slug: "ws", name: "example" };
  const nonces = new Set();
  const repo = {
    resolveGrant: async () => [{ projectId: project.id }],
    access: async () => ({ edit: true }),
    documents: () => ({}),
    projects: async () => [project],
    authorize: noop,
    audit: noop,
    purgeChallenges: noop,
    saveChallenge: async (d) => nonces.add(d),
    consumeChallenge: async (d) => (nonces.delete(d) ? [{}] : []),
  };
  const app = createMcp(
    createMcpService((fn) => fn(repo)),
    async () => ({ id: "u", email: "test@example.org" }),
  );
  const rpc = (body) =>
    app.request("/", {
      method: "POST",
      headers: { authorization: "Bearer fixture", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
  assert.equal((await rpc({ method: "notifications/cancelled" })).status, 202);
  const bad = await rpc({ id: 1, method: "tools/call", params: { name: "unknown", arguments: {} } });
  assert.equal((await bad.json()).error.code, -32601);
  const url =
    "/authorize?" +
    new URLSearchParams({
      client_id: "fixture",
      redirect_uri: origin + "/callback",
      state: "opaque",
      response_type: "code",
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
    });
  const form = await app.request(url);
  const cookie = form.headers.get("set-cookie").split(";")[0];
  const nonce = (await form.text()).match(/name="csrf" value="([^"]+)"/)[1];
  const post = (csrf) =>
    app.request(url, {
      method: "POST",
      headers: { cookie, origin },
      body: new URLSearchParams({ project: JSON.stringify(project), csrf }),
    });
  assert.equal((await post("wrong")).status, 403);
  assert.equal((await post(nonce)).status, 303);
  assert.equal((await post(nonce)).status, 403);
  delete process.env.BETTER_AUTH_URL;
});
test("置換は一意一致のみ。特殊な置換文字もテキストとして扱う", () => {
  assert.equal(replace("abcd", { before: "bc", after: "$&" }), "a$&d");
  assert.throws(() => replace("aaa", { before: "aa", after: "b" }));
  assert.ok(confidential("Bearer token"));
});
test("検証枠を確保し5回目の不正応答を保存しない", async () => {
  const calls = [];
  const fake = {
    async generate(e, role, data, signal) {
      calls.push(role);
      if (role === "planner") return { output: { steps: ["writer", "writer", "writer"] } };
      if (role === "verifier") throw Error("invalid");
      return provider.generate(e, role, data, signal);
    },
  };
  await assert.rejects(
    analyze(
      { request: { ...request, feature: "summary", mode: "multi" }, provider: "mock" },
      [doc],
      fake,
      new AbortController().signal,
      noop,
      noop,
      noop,
    ),
    /invalid/,
  );
  assert.deepEqual(calls, ["planner", "writer", "writer", "writer", "verifier"]);
});
test("片側だけの比較は保留", async () => {
  const result = await analyze(
    { request: { ...request, feature: "compare" }, provider: "mock" },
    [doc],
    provider,
    new AbortController().signal,
    noop,
    noop,
    noop,
  );
  assert.equal(result.insufficient, true);
});
test("文書提案の受付から承認・復元・競合とリース失効まで", { skip: !process.env.ARTISYNC_PGLITE }, async (t) => {
  const { PGlite } = await import(process.env.ARTISYNC_PGLITE);
  const pg = new PGlite();
  t.after(() => pg.close());
  for (const file of readdirSync("drizzle")
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    await pg.exec(readFileSync("drizzle/" + file, "utf8"));
  }
  const projectId = crypto.randomUUID();
  await pg.exec(`insert into "user"(id,name,email) values('u','test','test@example.org');
 insert into organization(id,name,slug) values('w','test','ws');
 insert into member(id,user_id,organization_id,role) values('m','u','w','owner');
 insert into passkey(id,public_key,user_id,credential_id,counter,device_type,backed_up) values('k','key','u','cred',0,'test',false);
 insert into projects(id,name,workspace_id) values('${projectId}','test','w');
 insert into documents(id,title,body,project_id,workspace_id) values('${doc.id}','test','original','${projectId}','w');`);
  const fixture = "data:text/javascript,export const db = {}";
  const h = registerHooks({
    resolve(specifier, context, next) {
      return specifier === "@/db" ? { url: fixture, shortCircuit: true } : next(specifier, context);
    },
  });
  const { db } = await import(fixture);
  db.$client = {
    connect: async () => ({
      release() {},
      query: (sql, values = []) =>
        pg.query(
          sql,
          values.map((v) => (v === undefined ? null : v)),
        ),
    }),
  };
  const { session, work, mcp, receive } = await import("../src/server/agent-bootstrap.ts");
  const { transaction } = await import("../src/server/infrastructure/ai-agents/store.ts");
  const { createAgentRoutes } = await import("../src/server/presentation/routes/ai-agents.ts");
  h.deregister();
  const app = new Hono().route(
    "/workspaces/:slug/projects/:projectId/ai",
    createAgentRoutes(session, async () => ({ id: "u" })),
  );
  const api = session({ actor: "u", slug: "ws", projectId });
  const scope = { actor: "u", slug: "ws", projectId };
  const secret = "test-".repeat(8);
  process.env.AI_GITHUB_REPOSITORIES = JSON.stringify([{ id: 1, name: "org/test", projectId, secret }]);
  const payload = JSON.stringify({
    action: "closed",
    repository: { id: 1, full_name: "org/test" },
    number: 1,
    pull_request: { merged: true, base: { ref: "main" }, merge_commit_sha: "a".repeat(40) },
  });
  const signature = "sha256=" + createHmac("sha256", secret).update(payload).digest("hex");
  await assert.rejects(receive(payload, "invalid", crypto.randomUUID()), { status: 403 });
  assert.equal(await receive(payload, signature, crypto.randomUUID()), true);
  assert.equal(await receive(payload, signature, crypto.randomUUID()), false);
  assert.equal((await api.runs()).length, 0);
  process.env.MCP_CLIENT_ID = "fixture";
  process.env.MCP_REDIRECT_URI = "https://example.org/oauth";
  const verifier = "x".repeat(48);
  const code = await mcp.authorize(scope, true, createHash("sha256").update(verifier).digest("base64url"));
  assert.equal(await mcp.exchange(code, "wrong"), undefined);
  const token = (await mcp.exchange(code, verifier)).access_token;
  assert.equal(await mcp.exchange(code, verifier), undefined);
  const params = {
    name: "propose_document_change",
    arguments: {
      projectId,
      documentId: doc.id,
      baseRevision: 1,
      before: "original",
      after: "edited",
      reason: "review",
      key: "test",
    },
  };
  const proposal = await mcp.invoke(token, "tools/call", params);
  assert.deepEqual(await mcp.invoke(token, "tools/call", params), proposal);
  assert.equal((await api.runs())[0].provider, "mcp");
  const [grant] = await api.grants();
  await api.revoke(grant.id);
  assert.equal(await mcp.invoke(token, "tools/call", params), null);
  const path = "/workspaces/ws/projects/" + projectId + "/ai";
  assert.equal((await app.request(path + "/capabilities")).status, 200);
  const post = async (data) =>
    app.request(path + "/runs", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify(data),
    });
  assert.equal((await post({ ...request, key: "foreign", targetIds: [crypto.randomUUID()] })).status, 404);
  assert.equal((await post({ ...request, key: "wrong", targetType: "task" })).status, 422);
  const r = await api.start(request, "one");
  assert.equal((await api.start(request, "one")).id, r.id);
  await assert.rejects(api.start({ ...request, instruction: "different" }, "one"), { status: 409 });
  await work();
  const done = await api.runs(r.id);
  assert.equal(done.status, "Completed", done.reason);
  const [p] = await api.proposals();
  const current = async () => (await pg.query("select body,revision from documents")).rows[0];
  assert.equal((await current()).body, "original");
  await pg.exec(`insert into "user"(id,name,email) values('v','reviewer','reviewer@example.org');
  insert into member(id,user_id,organization_id,role) values('m2','v','w','member');
  insert into passkey(id,public_key,user_id,credential_id,counter,device_type,backed_up) values('k2','key','v','cred2',0,'test',false)`);
  const reviewer = session({ ...scope, actor: "v" });
  assert.ok((await reviewer.proposals()).some((item) => item.id === p.id));
  assert.equal((await reviewer.runs(r.id)).mine, false);
  await reviewer.decision(p.id, "approve", 1);
  assert.deepEqual(await current(), { body: "original\n\nadd", revision: 2 });
  await api.decision(p.id, "undo", 2);
  assert.deepEqual(await current(), { body: "original", revision: 3 });
  await api.start(request, "two");
  await work();
  const [second] = await api.proposals();
  const privateRun = await api.start({ ...request, feature: "summary" }, "personal");
  await assert.rejects(reviewer.runs(privateRun.id), { status: 404 });
  await api.cancel(privateRun.id);
  const creation = await api.start({ ...request, feature: "create", instruction: "new doc" }, "new");
  await work();
  const draft = (await reviewer.proposals()).find((item) => item.run_id === creation.id);
  const created = await reviewer.decision(draft.id, "approve", 0);
  assert.ok(created.target);
  assert.equal((await reviewer.proposals()).find((item) => item.id === draft.id).document_id, created.target);
  const failed = await api.start({ ...request, feature: "summary" }, "failure");
  await pg.exec("update documents set body='Bearer secret' where title='test'");
  await work();
  assert.equal((await api.runs(failed.id)).status, "Failed");
  assert.deepEqual(
    (await pg.query("select active,calls,tokens from ai_budget_reservations where run_id=$1", [failed.id])).rows[0],
    { active: false, calls: 0, tokens: 0 },
  );
  await pg.exec("update documents set body='original' where title='test'");
  await pg.exec("update documents set revision=4");
  await assert.rejects(api.decision(second.id, "approve", 3, undefined, true), { status: 409 });
  const gem = { provider: "gemini", model: "fixture" };
  const groq = { provider: "groq", model: "fixture" };
  for (const prefix of ["GEMINI", "GROQ"]) {
    for (const [k, v] of Object.entries({
      MODELS: "fixture",
      API_KEY: "fixture",
      FREE_CONFIRMED: "true",
      DAILY: 50,
      RPM: 10,
      TPM: 100000,
    }))
      process.env[prefix + "_" + k] = String(v);
  }
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    if (url.includes("googleapis")) return new Response("", { status: 429 });
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              answer: "ok",
              citations: [{ id: doc.id, quote: "original" }],
              insufficient: false,
              patch: null,
            }),
          },
        },
      ],
    });
  });
  const config = { default: gem, overrides: {}, daily: 50, consents: ["gemini"] };
  await api.save(config);
  const external = await api.start({ ...request, feature: "summary" }, "gem");
  await work();
  assert.equal((await api.runs(external.id)).status, "Held");
  assert.equal(calls.length, 1);
  await assert.rejects(api.retry(external.id, "switch", groq), { status: 503 });
  await api.save({ ...config, consents: ["gemini", "groq"] });
  const child = await api.retry(external.id, "switch", groq);
  assert.equal((await api.runs(external.id)).status, "Superseded");
  await work();
  assert.equal((await api.runs(child.id)).status, "Completed");
  assert.equal(calls.length, 2);
  const auto = { ...config, default: { provider: "mock", model: "local-v1" }, onVersion: true };
  await api.save(auto);
  await api.onVersion(doc.id, 4);
  await pg.exec("update documents set revision=5");
  await api.onVersion(doc.id, 5);
  assert.deepEqual(
    (await api.runs()).filter((r) => r.request.eventRevision).map((r) => r.status),
    ["Queued", "Cancelled"],
  );
  await work();
  assert.equal(calls.length, 2);
  // 実際の JSONB 末尾置換と予約精算を通して検証する。
  await api.save({ ...config, default: groq, consents: ["groq"] });
  process.env.GROQ_BUCKET = "retry-metrics";
  const retryRun = await api.start({ ...request, feature: "summary" }, "retry-metrics");
  let attempt = 0;
  t.mock.method(globalThis, "fetch", async () => {
    attempt++;
    if (attempt === 1) throw new Error("offline");
    if (attempt === 2) return new Response("invalid");
    return Response.json({
      usage: { prompt_tokens: 15, completion_tokens: 5 },
      choices: [
        {
          message: {
            content: JSON.stringify({
              answer: "ok",
              citations: [{ id: doc.id, quote: "original" }],
              insufficient: false,
              patch: null,
            }),
          },
        },
      ],
    });
  });
  await work();
  const retried = await api.runs(retryRun.id);
  assert.equal(retried.status, "Completed", retried.reason);
  assert.deepEqual(
    retried.metrics.map((m) => m.error),
    ["transport", "invalid_output", undefined],
  );
  assert.ok(retried.metrics.every((m) => !m.pending && Number.isFinite(m.ms)));
  const [first, secondAttempt, last] = retried.metrics;
  assert.equal(last.accountedTokens, 20);
  const settled = await pg.query("select active,calls,tokens from ai_budget_reservations where run_id=$1", [
    retryRun.id,
  ]);
  assert.deepEqual(settled.rows[0], { active: false, calls: 3, tokens: first.estimate + secondAttempt.estimate + 20 });
  await pg.exec(`insert into ai_runs(project_id,actor,request_key,request,provider,model,status,created_at)
  select '${projectId}','u','history-'||n,'{}','mock','local-v1','Completed',now()+n*interval '1 second' from generate_series(1,51) n;
  insert into ai_proposals(project_id,actor,run_id,revision,patch,created_at)
  select project_id,actor,id,0,'{}',created_at from ai_runs where request_key like 'history-%'`);
  assert.equal((await api.runs()).length, 50);
  assert.equal((await reviewer.proposals()).length, 50);
  assert.equal((await api.runs(r.id)).id, r.id);
  await pg.exec("update member set role='observer'");
  await assert.rejects(api.start(request, "three"), { status: 403 });
  await assert.rejects(api.decision(second.id, "approve", 3), { status: 403 });
  await pg.exec("update ai_runs set status='Running',expires=now()-interval '1 minute'");
  await work();
  await assert.rejects(
    transaction((s) => s.fence(done)),
    { status: 409 },
  );
  assert.equal((await api.runs(r.id)).status, "Held");
});
test.after(() => hooks.deregister());
