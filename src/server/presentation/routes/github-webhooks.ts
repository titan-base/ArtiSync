import { Hono } from "hono";
import { z } from "zod";
import { Problem } from "../../domain/ai-agents/types";
import { defaultLimit } from "../request-guards";

export function githubHooks(receive: (body: string, signature: string, delivery: string) => Promise<boolean>) {
  const app = new Hono();
  app.post("/", defaultLimit.middleware, async (c) => {
    if (c.req.header("x-github-event") !== "pull_request") return c.body(null, 204);
    try {
      const registered = await receive(
        await c.req.text(),
        c.req.header("x-hub-signature-256") || "",
        z.uuid().parse(c.req.header("x-github-delivery")),
      );
      return c.json({ registered });
    } catch (e) {
      if (e instanceof Problem) return c.json({ error: e.message }, e.status);
      if (e instanceof z.ZodError || e instanceof SyntaxError) return c.body(null, 422);
      return c.body(null, 500);
    }
  });
  return app;
}
