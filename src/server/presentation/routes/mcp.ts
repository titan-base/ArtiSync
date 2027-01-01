import { Hono } from "hono";
import { setCookie, getCookie, deleteCookie } from "hono/cookie";
import { html } from "hono/html";
import { z } from "zod";
import { UnknownMethod, Problem } from "../../domain/ai-agents/types";
import { defaultLimit, type GetRequestUser } from "../request-guards";
import type { McpService } from "../../application/ai-agents/mcp";

export function createMcp(api: McpService, login: GetRequestUser) {
  const app = new Hono();
  const origin = process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).origin : "";
  const client = process.env.MCP_CLIENT_ID;
  const redirect = process.env.MCP_REDIRECT_URI;
  if (!client || !redirect || !origin || !URL.canParse(redirect)) return app;
  const target = new URL(redirect);
  if (
    target.protocol !== "https:" &&
    !(target.protocol === "http:" && ["localhost", "127.0.0.1"].includes(target.hostname))
  )
    return app;
  const resource = origin + "/api/mcp";
  const registration = {
    client_id: z.literal(client),
    redirect_uri: z.literal(redirect),
    resource: z.literal(resource).optional(),
  };
  const authorization = z.object({
    ...registration,
    response_type: z.literal("code"),
    state: z.string().min(1).max(1024),
    code_challenge: z.string().regex(/^[\w-]{43}$/),
    code_challenge_method: z.literal("S256"),
    scope: z.enum(["read", "read write"]).default("read"),
  });
  app.onError((e, c) =>
    c.json({ error: e instanceof Problem ? e.message : "invalid_request" }, e instanceof Problem ? e.status : 400),
  );
  app.use("*", defaultLimit.middleware);
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    c.header("Referrer-Policy", "same-origin");
    if (c.req.header("origin") && c.req.header("origin") !== origin) return c.json({ error: "invalid_origin" }, 403);
    await next();
  });
  app.get("/metadata", (c) =>
    c.json({
      issuer: origin,
      authorization_endpoint: resource + "/authorize",
      token_endpoint: resource + "/token",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["read", "write"],
    }),
  );
  app.get("/resource", (c) =>
    c.json({ resource, authorization_servers: [origin], scopes_supported: ["read", "write"] }),
  );
  app.get("/authorize", async (c) => {
    const user = await login(c.req.raw.headers);
    if (!user) return c.text("ArtiSync にログインし、パスキー登録後にもう一度接続してください。", 401);
    const q = authorization.parse(c.req.query());
    const nonce = await api.challenge(user.id, JSON.stringify(q));
    setCookie(c, "mcp_csrf", nonce, {
      httpOnly: true,
      sameSite: "Strict",
      secure: origin.startsWith("https:"),
      path: "/api/mcp/authorize",
      maxAge: 300,
    });
    const projects = await api.projects(user.id);
    return c.html(
      html`<!doctype html>
        <html lang="ja">
          <meta charset="utf-8" /><title>ArtiSync MCP 接続</title>
          <h1>外部AIの接続許可</h1>
          <p>
            ${user.email} として
            ${client}（${target.origin}）に1時間、選択したプロジェクトの文書検索と本文の閲覧を許可します。
          </p>
          <form method="post">
            <input type="hidden" name="csrf" value="${nonce}" />
            <select required name="project">
              <option value="">プロジェクトを選択</option>
              ${projects.map((p) => html`<option value="${JSON.stringify(p)}">${p.slug} / ${p.name}</option>`)}
            </select>
            ${q.scope === "read write" ? html`<label><input type="checkbox" name="write" />作成・変更の提案も許可する</label>` : ""}
            <button>接続を許可する</button>
          </form>
          <p>許可しない場合はこの画面を閉じてください。</p>
        </html>`,
    );
  });
  app.post("/authorize", async (c) => {
    if (c.req.header("origin") !== origin) return c.text("Forbidden", 403);
    const user = await login(c.req.raw.headers);
    if (!user) return c.text("Unauthorized", 401);
    const q = authorization.parse(c.req.query());
    const body = await c.req.parseBody();
    const nonce = getCookie(c, "mcp_csrf");
    if (!nonce || body.csrf !== nonce || !(await api.consume(user.id, JSON.stringify(q), nonce)))
      return c.text("Forbidden", 403);
    deleteCookie(c, "mcp_csrf", { path: "/api/mcp/authorize" });
    const { id, slug } = z.object({ id: z.uuid(), slug: z.string() }).parse(JSON.parse(String(body.project)));
    const code = await api.authorize(
      { actor: user.id, projectId: id, slug },
      q.scope === "read write" && body.write === "on",
      q.code_challenge,
    );
    const url = new URL(redirect);
    url.searchParams.set("code", code);
    url.searchParams.set("state", q.state);
    return c.redirect(url.href, 303);
  });
  app.post("/token", async (c) => {
    const data = z
      .object({
        ...registration,
        grant_type: z.literal("authorization_code"),
        code: z.string(),
        code_verifier: z.string().regex(/^[a-zA-Z0-9._~-]{43,128}$/),
      })
      .parse(await c.req.parseBody());
    const token = await api.exchange(data.code, data.code_verifier);
    return token ? c.json(token) : c.json({ error: "invalid_grant" }, 400);
  });
  app.post("/", async (c) => {
    const token = c.req.header("authorization")?.match(/^Bearer ([\w-]+)$/i)?.[1];
    const unauthorized = () => {
      c.header("WWW-Authenticate", 'Bearer resource_metadata="' + resource + '/resource"');
      return c.json({ error: "invalid_token" }, 401);
    };
    if (!token) return unauthorized();
    const { id, method, params } = z
      .object({
        jsonrpc: z.literal("2.0"),
        id: z.union([z.string(), z.number()]).optional(),
        method: z.string(),
        params: z.unknown().optional(),
      })
      .parse(await c.req.json());
    if (id === undefined && !method.startsWith("notifications/")) return c.body(null, 400);
    try {
      const result = await api.invoke(token, method, params);
      if (!result) return unauthorized();
      return id === undefined ? c.body(null, 202) : c.json({ jsonrpc: "2.0", id, result });
    } catch (e) {
      return c.json({
        jsonrpc: "2.0",
        id,
        error: {
          code: e instanceof UnknownMethod ? -32601 : -32602,
          message: e instanceof Problem ? e.message : "Invalid request",
        },
      });
    }
  });
  return app;
}
