import { streamSSE } from "hono/streaming";
import { NodeConflict } from "../../domain/ideas/operations";
import { OperationError } from "../../domain/workspaces/errors";
import { operation, patch, create, presence, query } from "./idea-operations";
import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { maxProjectBytes, tree } from "@/lib/ideas";
import { BoardDeleted, type createIdeaService, type IdeaTarget } from "../../application/ideas/ideas";
import { guardMutations, handleOperationError, requestLimit, requireUser, type GetRequestUser, type UserEnv } from "../request-guards";

const saveLimit = requestLimit(maxProjectBytes, "保存リクエストのサイズが上限（2 MiB）を超えています。");
const saveInput = z.object({
  files: tree,
  revision: z.int().nonnegative().max(2147483646),
  operation: z.uuid(),
});

// /workspaces/:slug/projects/:projectId/ideas の下に置く。
function requestTarget(c: Context<UserEnv>): IdeaTarget {
  return { userId: c.get("user").id, slug: c.req.param("slug") ?? "", projectId: c.req.param("projectId") ?? "" };
}

export function createIdeaRoutes(service: ReturnType<typeof createIdeaService>, getUser: GetRequestUser) {
  const routes = new Hono<UserEnv>();
  routes.onError(handleOperationError);
  routes.use("*", requireUser(getUser));
  routes.use("*", guardMutations({ limitFor: () => saveLimit }));

  routes.use("*", async (c, next) => {
    if (!z.uuid().safeParse(c.req.param("projectId")).success) return c.notFound();
    await next();
  });
  routes.use("/boards/:boardId/*", async (c, next) => {
    if (!z.uuid().safeParse(c.req.param("boardId")).success) return c.notFound();
    await next();
  });
  for (const kind of ["folder", "board"] as const) {
    const path = kind === "folder" ? "/folders" : "/boards";
    const item = kind === "folder" ? "/folders/:folderId" : "/boards/:boardId";
    routes.use(item, async (c, next) => {
      if (!z.uuid().safeParse(c.req.param(kind + "Id")).success) return c.notFound();
      await next();
    });
    routes.post(path, zValidator("json", create), async c =>
      c.json(await service.change(requestTarget(c), { kind, action: "create", ...c.req.valid("json") })));
    routes.patch(item, zValidator("json", patch), async c =>
      c.json(await service.change(requestTarget(c), { kind, action: "patch", id: c.req.param(kind + "Id")!, ...c.req.valid("json") })));
    routes.delete(item, async c =>
      c.json(await service.change(requestTarget(c), { kind, action: "delete", id: c.req.param(kind + "Id")! })));
  }
  routes.get("/tree", async c => c.json(await service.tree(requestTarget(c))));
  routes.get("/boards/:boardId", async c => c.json(await service.board(requestTarget(c), c.req.param("boardId"))));
  routes.post("/boards/:boardId/operations", zValidator("json", operation), async c => {
    try {
      return c.json(await service.apply(requestTarget(c), c.req.param("boardId"), c.req.valid("json")));
    } catch (error) {
      if (!(error instanceof NodeConflict)) throw error;
      return error.latest ? c.json({ code: "node-conflict", latest: error.latest }, 409)
        : c.json({ code: "node-deleted" }, 404);
    }
  });
  routes.post("/boards/:boardId/presence", zValidator("json", presence), async c => {
    const { tab, editingNodeId } = c.req.valid("json");
    await service.editing(requestTarget(c), c.req.param("boardId"), tab ?? "", editingNodeId);
    return c.body(null, 204);
  });
  routes.get("/boards/:boardId/stream", zValidator("query", query), async c => {
    const target = requestTarget(c);
    const { since, tab } = c.req.valid("query");
    const room = await service.subscription(target, c.req.param("boardId"), tab ?? "");
    c.header("X-Accel-Buffering", "no");
    const response = streamSSE(c, async stream => {
      const last = Number(c.req.header("Last-Event-ID"));
      let cursor = Number.isSafeInteger(last) && last <= 2147483647 ? Math.max(since, last) : since;
      let wake: (() => void) | undefined;
      let previousPresence: string | undefined;
      let pending = true;
      const leave = room.join(() => { pending = true; wake?.(); });
      const stop = () => { leave?.(); wake?.(); };
      stream.onAbort(stop);
      const signal = c.req.raw.signal;
      signal.addEventListener("abort", stop);
      try {
        while (!stream.aborted && !signal.aborted) {
          pending = false;
          if ((await getUser(c.req.raw.headers))?.id !== target.userId)
            throw new OperationError("not-found", "セッションが終了しました。");
          const { events, presence } = await room.read(cursor);
          for (const diff of events) {
            await stream.writeSSE({ event: "operation", id: String(diff.revision), data: JSON.stringify(diff) });
            cursor = diff.revision;
          }
          if (events.length === 100) continue;
          const data = JSON.stringify({ members: presence, editable: room.editable });
          if (data !== previousPresence) {
            await stream.writeSSE({ event: "presence", data });
            previousPresence = data;
          } else if (!events.length) {
            await stream.writeSSE({ event: "ping", data: "" });
          }
          if (!pending && !stream.aborted && !signal.aborted) await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, 4000);
            wake = () => { clearTimeout(timer); resolve(); };
          });
        }
      } catch (error) {
        if (error instanceof BoardDeleted) await stream.writeSSE({ event: "board-deleted", data: "{}" });
        else if (error instanceof OperationError) await stream.writeSSE({ event: "access-revoked",
          data: JSON.stringify({ status: error.kind === "forbidden" ? 403 : 404 }) });
        else if (!stream.aborted) throw error;
      } finally {
        signal.removeEventListener("abort", stop);
        stop();
      }
    });
    response.headers.set("Cache-Control", "no-store, no-transform");
    return response;
  });

  if (service.legacy) routes
    .get("/", async (c) => c.json(await service.get(requestTarget(c))))
    .put("/", zValidator("json", saveInput), async (c) => {
      const result = await service.save(requestTarget(c), c.req.valid("json"));
      if (result.status === "conflict") {
        return c.json({
          error: "別の画面またはメンバーによって更新されました。",
          files: result.files,
          revision: result.revision,
        }, 409);
      }
      return c.json({ files: result.files, revision: result.revision }, 200);
    });
  return routes;
}
