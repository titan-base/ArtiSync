import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { InviteService } from "../../application/invites/invites";
import { guardMutations, handleOperationError, requireUser, type GetRequestUser, type UserEnv } from "../request-guards";

// 招待された人が使う API。リンクの管理は workspaces のルートにある。
export function createInviteRoutes(service: InviteService, getUser: GetRequestUser) {
  const routes = new Hono<UserEnv>();
  routes.onError(handleOperationError);
  routes.use("*", requireUser(getUser));
  routes.use("*", guardMutations());

  return routes.post("/:token/accept", zValidator("param", z.object({ token: z.string().min(1).max(200) })), async (c) =>
    c.json(await service.accept(c.req.valid("param").token, c.get("user"))));
}
