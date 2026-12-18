import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { maxImageBytes, type ImageService } from "../../application/images/images";
import { inviteDurations, type InviteService } from "../../application/invites/invites";
import type { ProjectService } from "../../application/projects/projects";
import { workspaceRoles, type WorkspaceService } from "../../application/workspaces/workspaces";
import { guardMutations, handleOperationError, nameField, requestActor, requestLimit, requireUser, type GetRequestUser, type UserEnv } from "../request-guards";

const nameInput = z.object({ name: nameField });
// 削除の確認で入力した名前。空白も含めて比べるので整形しない。
const confirmationInput = z.object({ confirmation: z.string().max(200) });
const roleInput = z.object({ role: z.enum(workspaceRoles) });
const slugParam = z.object({ slug: z.string().min(1) });
const memberParam = slugParam.extend({ memberId: z.string().min(1) });
const idParam = slugParam.extend({ id: z.uuid() });
const inviteInput = z.object({
  email: z.email().max(254).optional(),
  duration: z.enum(inviteDurations as [typeof inviteDurations[number], ...typeof inviteDurations]).default("7d"),
});
const iconLimit = requestLimit(maxImageBytes, "画像は2 MBまでです。");

export function createWorkspaceRoutes({ workspaces, projects, invites, images, getUser }: {
  workspaces: WorkspaceService;
  projects: ProjectService;
  invites: InviteService;
  images: ImageService;
  getUser: GetRequestUser;
}) {
  const routes = new Hono<UserEnv>();
  routes.onError(handleOperationError);
  routes.use("*", requireUser(getUser));

  const guardJson = guardMutations();
  const guardIcon = guardMutations({
    limitFor: () => iconLimit,
    acceptsMediaType: (type) => type?.startsWith("image/") ?? false,
    mediaTypeError: "画像ファイルを送ってください。",
  });
  routes.use("*", (c, next) => c.req.method === "PUT" && c.req.path.endsWith("/icon") ? guardIcon(c, next) : guardJson(c, next));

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

    .put("/:slug/icon", zValidator("param", slugParam), async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      return c.json({ iconId: await images.setTeamIcon(c.get("user").id, c.req.valid("param").slug, bytes) });
    })
    .delete("/:slug/icon", zValidator("param", slugParam), async (c) => {
      await images.removeTeamIcon(c.get("user").id, c.req.valid("param").slug);
      return c.json({ deleted: true });
    })
    .get("/:slug/images/:id", zValidator("param", idParam), async (c) => {
      const { slug, id } = c.req.valid("param");
      const { contentType, bytes } = await images.read(c.get("user").id, slug, id);
      return c.body(bytes, 200, { "Content-Type": contentType, "X-Content-Type-Options": "nosniff" });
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
    })

    .get("/:slug/invite-links", zValidator("param", slugParam), async (c) =>
      c.json(await invites.list(c.get("user").id, c.req.valid("param").slug)))
    .post("/:slug/invite-links", zValidator("param", slugParam), zValidator("json", inviteInput), async (c) =>
      c.json(await invites.create(c.get("user").id, c.req.valid("param").slug, c.req.valid("json")), 201))
    .get("/:slug/invite-links/:id/token", zValidator("param", idParam), async (c) => {
      const { slug, id } = c.req.valid("param");
      return c.json({ token: await invites.revealToken(c.get("user").id, slug, id) });
    })
    .delete("/:slug/invite-links/:id", zValidator("param", idParam), async (c) => {
      const { slug, id } = c.req.valid("param");
      await invites.revoke(c.get("user").id, slug, id);
      return c.json({ revoked: true });
    })

    .get("/:slug/join-requests", zValidator("param", slugParam), async (c) =>
      c.json(await invites.listRequests(c.get("user").id, c.req.valid("param").slug)))
    .post("/:slug/join-requests/:id/approve", zValidator("param", idParam),
      zValidator("json", z.object({ role: z.enum(workspaceRoles).default("member") })), async (c) => {
        const { slug, id } = c.req.valid("param");
        await invites.approveRequest(c.get("user").id, slug, id, c.req.valid("json").role);
        return c.json({ approved: true });
      })
    .delete("/:slug/join-requests/:id", zValidator("param", idParam), async (c) => {
      const { slug, id } = c.req.valid("param");
      await invites.rejectRequest(c.get("user").id, slug, id);
      return c.json({ rejected: true });
    })

    .get("/:slug/projects", zValidator("param", slugParam), async (c) =>
      c.json(await projects.list(c.get("user").id, c.req.valid("param").slug)))
    .post("/:slug/projects", zValidator("param", slugParam), zValidator("json", nameInput), async (c) =>
      c.json(await projects.create(c.get("user").id, c.req.valid("param").slug, c.req.valid("json").name), 201))
    .patch("/:slug/projects/:id", zValidator("param", idParam), zValidator("json", nameInput), async (c) => {
      const { slug, id } = c.req.valid("param");
      return c.json(await projects.rename(c.get("user").id, slug, id, c.req.valid("json").name));
    })
    .delete("/:slug/projects/:id", zValidator("param", idParam), zValidator("json", confirmationInput), async (c) => {
      const { slug, id } = c.req.valid("param");
      await projects.remove(c.get("user").id, slug, id, c.req.valid("json").confirmation);
      return c.json({ deleted: true });
    });
}
