import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { workspaceRoles, type WorkspaceService } from "../../application/workspaces/workspaces";
import { guardMutations, handleOperationError, nameField, requestActor, requireUser, type GetRequestUser, type UserEnv } from "../request-guards";

const nameInput = z.object({ name: nameField });
// 削除の確認で入力した名前。空白も含めて比べるので整形しない。
const confirmationInput = z.object({ confirmation: z.string().max(200) });
const roleInput = z.object({ role: z.enum(workspaceRoles) });
const slugParam = z.object({ slug: z.string().min(1) });
const memberParam = slugParam.extend({ memberId: z.string().min(1) });

export function createWorkspaceRoutes({ workspaces, getUser }: {
  workspaces: WorkspaceService;
  getUser: GetRequestUser;
}) {
  const routes = new Hono<UserEnv>();
  routes.onError(handleOperationError);
  routes.use("*", requireUser(getUser));

  routes.use("*", guardMutations());

  return routes
    .get("/", async (c) => c.json(await workspaces.list(c.get("user").id)))
    .post("/", zValidator("json", nameInput), async (c) =>
      c.json(await workspaces.createTeam(requestActor(c), c.req.valid("json").name), 201))
    .patch("/:slug", zValidator("param", slugParam), zValidator("json", nameInput), async (c) => {
      await workspaces.renameTeam(requestActor(c), c.req.valid("param").slug, c.req.valid("json").name);
      return c.json({ renamed: true });
    })
    .delete("/:slug", zValidator("param", slugParam), zValidator("json", confirmationInput), async (c) => {
      await workspaces.deleteTeam(requestActor(c), c.req.valid("param").slug, c.req.valid("json").confirmation);
      return c.json({ deleted: true });
    })

    .get("/:slug/members", zValidator("param", slugParam), async (c) =>
      c.json(await workspaces.listMembers(c.get("user").id, c.req.valid("param").slug)))
    .delete("/:slug/members/me", zValidator("param", slugParam), async (c) => {
      await workspaces.leave(requestActor(c), c.req.valid("param").slug);
      return c.json({ left: true });
    })
    .patch("/:slug/members/:memberId", zValidator("param", memberParam), zValidator("json", roleInput), async (c) => {
      const { slug, memberId } = c.req.valid("param");
      await workspaces.changeRole(requestActor(c), slug, memberId, c.req.valid("json").role);
      return c.json({ changed: true });
    })
    .delete("/:slug/members/:memberId", zValidator("param", memberParam), async (c) => {
      const { slug, memberId } = c.req.valid("param");
      await workspaces.removeMember(requestActor(c), slug, memberId);
      return c.json({ removed: true });
    })
    .post("/:slug/members/:memberId/transfer", zValidator("param", memberParam), async (c) => {
      const { slug, memberId } = c.req.valid("param");
      await workspaces.transferOwnership(requestActor(c), slug, memberId);
      return c.json({ transferred: true });
    });
}
