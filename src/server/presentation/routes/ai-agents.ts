import { Hono } from "hono";
import { z } from "zod";
import { guardMutations } from "../request-guards";
import { Problem, type Scope } from "../../domain/ai-agents/types";
import type { Session } from "../../application/ai-agents/service";

const endpoint = z.strictObject({ provider: z.enum(["mock", "gemini", "groq"]), model: z.string().min(1).max(120) });
const feature = z.enum(["summary", "change", "create", "compare", "search"]);
const settings = z.strictObject({
  default: endpoint,
  overrides: z.partialRecord(feature, endpoint),
  consents: z.array(z.enum(["gemini", "groq"])).max(2),
  daily: z.number().int().min(1).max(500),
  onVersion: z.boolean().default(false),
  codeConsents: z
    .array(z.enum(["gemini", "groq"]))
    .max(2)
    .default([]),
});
const key = z
  .string()
  .min(1)
  .max(120)
  .refine((v) => !/^(mcp|event):/.test(v));
const job = z
  .strictObject({
    feature,
    targetType: z.literal("document").default("document"),
    targetIds: z.array(z.uuid()).max(5),
    instruction: z.string().trim().max(2000),
    mode: z.enum(["fixed", "single", "multi"]).default("single"),
    rag: z.boolean().default(false),
    mergeId: z.uuid().optional(),
    shared: z.boolean().optional(),
    key,
  })
  .refine(
    (j) =>
      new Set(j.targetIds).size === j.targetIds.length &&
      (j.feature === "search" || j.targetIds.length >= 1) &&
      (!["change", "create"].includes(j.feature) || (j.mode !== "fixed" && j.instruction.length > 0)),
  );
const decision = z.strictObject({
  action: z.enum(["approve", "reject"]),
  revision: z.number().int().nonnegative(),
  after: z
    .string()
    .min(1)
    .max(100000)
    .refine((v) => !!v.trim() && !v.includes("\0"))
    .optional(),
  acceptChanged: z.boolean().optional(),
});

export function createAgentRoutes(
  open: (s: Scope) => Session,
  login: (headers: Headers) => Promise<{ id: string } | null>,
) {
  const app = new Hono<{ Variables: { agent: Session } }>();
  app.onError((e, c) => {
    if (e instanceof Problem) return c.json({ error: e.message }, e.status);
    if (e instanceof z.ZodError || e instanceof SyntaxError) return c.json({ error: "入力を確認してください" }, 422);
    return c.json({ error: "AI処理に失敗しました" }, 500);
  });
  app.use("*", guardMutations());
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const user = await login(c.req.raw.headers);
    if (!user) return c.json({ error: "ログインしてください" }, 401);
    const { slug, projectId } = z.object({ slug: z.string(), projectId: z.uuid() }).parse(c.req.param());
    c.set("agent", open({ actor: user.id, slug, projectId: z.uuid().parse(projectId) }));
    await next();
  });
  app.get("/capabilities", async (c) => c.json(await c.var.agent.capabilities()));
  app.get("/settings", async (c) => c.json(await c.var.agent.settings()));
  app.put("/settings", async (c) => c.json(await c.var.agent.save(settings.parse(await c.req.json()))));
  app.get("/runs", async (c) => c.json(await c.var.agent.runs()));
  app.get("/runs/:id", async (c) => c.json(await c.var.agent.runs(z.uuid().parse(c.req.param("id")))));
  app.post("/runs", async (c) => {
    const { key, ...request } = job.parse(await c.req.json());
    const { id, status } = await c.var.agent.start(request, key);
    return c.json({ id, status }, 202);
  });
  app.post("/runs/:id/cancel", async (c) => c.json(await c.var.agent.cancel(z.uuid().parse(c.req.param("id")))));
  app.post("/runs/:id/retry", async (c) => {
    const data = z.strictObject({ key, endpoint: endpoint.optional() }).parse(await c.req.json());
    return c.json(await c.var.agent.retry(z.uuid().parse(c.req.param("id")), data.key, data.endpoint), 202);
  });
  app.get("/proposals", async (c) => c.json(await c.var.agent.proposals()));
  app.post("/proposals/:id/regenerate", async (c) => {
    const body = z.strictObject({ key, instruction: z.string().trim().max(2000).optional() }).parse(await c.req.json());
    return c.json(await c.var.agent.regenerate(z.uuid().parse(c.req.param("id")), body.key, body.instruction), 202);
  });
  app.post("/proposals/bulk-decision", async (c) => {
    const items = z
      .array(decision.extend({ id: z.uuid() }))
      .min(1)
      .max(25)
      .parse(await c.req.json());
    const results = [];
    for (const d of items) {
      try {
        results.push({
          id: d.id,
          ...(await c.var.agent.decision(d.id, d.action, d.revision, d.after, d.acceptChanged)),
        });
      } catch (e) {
        if (!(e instanceof Problem)) throw e;
        results.push({ id: d.id, error: e.message, status: e.status });
      }
    }
    return c.json(results);
  });
  app.post("/proposals/:id/decision", async (c) => {
    const d = decision.parse(await c.req.json());
    const result = await c.var.agent.decision(
      z.uuid().parse(c.req.param("id")),
      d.action,
      d.revision,
      d.after,
      d.acceptChanged,
    );
    return result.status === "Expired"
      ? c.json({ error: "対象が移動または削除されたため失効しました" }, 409)
      : c.json(result);
  });
  app.post("/changes/:id/undo", async (c) =>
    c.json(
      await c.var.agent.decision(
        z.uuid().parse(c.req.param("id")),
        "undo",
        z.object({ revision: z.number().int() }).parse(await c.req.json()).revision,
      ),
    ),
  );
  app.get("/operations", async (c) => c.json(await c.var.agent.operations()));
  app.get("/mcp-grants", async (c) => c.json(await c.var.agent.grants()));
  app.delete("/mcp-grants/:id", async (c) => c.json(await c.var.agent.revoke(z.uuid().parse(c.req.param("id")))));
  return app;
}
