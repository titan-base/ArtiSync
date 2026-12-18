import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { bodyLimit } from "hono/body-limit";
import { maxProjectBytes, projectName, tree } from "@/lib/ideas";
import type { createIdeaService } from "../../application/ideas/projects";

export function createIdeaRoutes(service: ReturnType<typeof createIdeaService>,
  authenticate: (headers: Headers) => Promise<string | null>) {
  const routes = new Hono<{ Variables: { owner: string } }>();
  const origin = process.env.BETTER_AUTH_URL && new URL(process.env.BETTER_AUTH_URL).origin;
  const limit = bodyLimit({ maxSize: maxProjectBytes, onError: c => c.body(null, 413) });
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const owner = await authenticate(c.req.raw.headers);
    if (!owner) return c.body(null, 401);
    c.set("owner", owner);
    const { method, url, body, signal } = c.req.raw;
    if (["GET", "HEAD", "OPTIONS"].includes(method)) return next();
    const from = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    if ((from !== undefined && from !== (origin || new URL(url).origin)) ||
        (site !== undefined && site !== "same-origin" && site !== "none")) return c.body(null, 403);
    if (c.req.header("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return c.body(null, 415);
    const length = c.req.header("content-length");
    if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maxProjectBytes))
      return c.body(null, 413);
    if (body) {
      // 宣言されたサイズにかかわらずストリーム全体を計測する。
      const headers = new Headers(c.req.raw.headers);
      headers.delete("content-length");
      const init = { headers, method, body, signal, duplex: "half" };
      c.req.raw = new Request(url, init);
    }
    return limit(c, next);
  });
  routes.post("/", zValidator("json", z.object({ name: projectName })), async c =>
    c.json({ id: await service.create(c.get("owner"), c.req.valid("json").name) }, 201));
  routes.put("/:id", zValidator("param", z.object({ id: z.uuid() })),
    zValidator("json", z.object({ files: tree, revision: z.int().nonnegative().max(2147483646), operation: z.uuid() })),
    async c => {
      const result = await service.save(c.get("owner"), c.req.valid("param").id, c.req.valid("json"));
      const status = { saved: 200, "not-found": 404, conflict: 409 } as const;
      return c.body(null, status[result]);
    });
  return routes;
}
