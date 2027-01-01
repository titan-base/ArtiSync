import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { documentHistoryPageSize, maxDocumentBytes, type createDocumentService, type DocumentTarget } from "../../application/documents/documents";
import { defaultLimit, guardMutations, handleOperationError, nameField as title, requestLimit, requireUser, type GetRequestUser, type UserEnv } from "../request-guards";

// JSON encodes a control byte as six ASCII bytes. Reserve space for the title and save metadata.
const maxSaveBytes = maxDocumentBytes * 6 + 4096;
const saveLimit = requestLimit(maxSaveBytes, "保存リクエストのサイズが上限を超えています。");
const id = z.uuid();
const nameInput = z.object({ name: title });
const folderInput = nameInput.extend({ parentId: id.nullable() });
const documentInput = z.object({ folderId: id.nullable(), title });
const writableRevisionField = z.number().int().positive().max(2147483646);
const saveInput = z.object({
  title,
  body: z.string().refine((body) => !body.includes("\u0000") && Buffer.byteLength(body, "utf8") <= maxDocumentBytes),
  baseRevision: writableRevisionField,
  requestId: id,
});
const revisionField = z.number().int().positive().max(2147483647);
const versionInput = z.object({
  revision: revisionField,
  message: z.string().trim().min(1).max(240).refine((value) => !value.includes("\u0000")),
});
const restoreInput = z.object({ revision: writableRevisionField, source: revisionField });
const placementInput = z.object({ parentId: id.nullable(), beforeId: id.optional(), projectId: id.optional() });

// /workspaces/:slug/projects/:projectId/documents の下に置く。
function requestTarget(c: Context<UserEnv>): DocumentTarget {
  return { userId: c.get("user").id, slug: c.req.param("slug") ?? "", projectId: c.req.param("projectId") ?? "" };
}

export function createDocumentRoutes(service: ReturnType<typeof createDocumentService>, getUser: GetRequestUser,
  onVersion?: (target: DocumentTarget, id: string, revision: number) => Promise<void>) {
  const routes = new Hono<UserEnv>();
  routes.onError(handleOperationError);
  routes.use("*", requireUser(getUser));
  routes.use("*", guardMutations({ limitFor: (method) => method === "PUT" ? saveLimit : defaultLimit }));

  return routes
    .get("/", async (c) => c.json(await service.list(requestTarget(c))))
    .post("/contents", zValidator("json", z.object({ ids: z.array(id).min(1).max(100) })), async (c) => {
      return c.json(await service.loadContents(requestTarget(c), c.req.valid("json").ids));
    })
    .patch("/placement/:kind/:id", zValidator("param", z.object({ kind: z.enum(["folders", "entries"]), id })),
      zValidator("json", placementInput), async (c) => {
        const { kind, id } = c.req.valid("param");
        const changes = await service.move(requestTarget(c), kind, id, c.req.valid("json"));
        return changes ? c.json(changes) : c.json({ error: "移動先または並び順を指定できません。" }, 409);
      })
    .post("/folders", zValidator("json", folderInput), async (c) => {
      const { parentId, name } = c.req.valid("json");
      const folder = await service.createFolder(requestTarget(c), parentId, name);
      return folder ? c.json(folder, 201) : c.notFound();
    })
    .patch("/folders/:id", zValidator("param", z.object({ id })), zValidator("json", nameInput), async (c) => {
      const folder = await service.renameFolder(requestTarget(c), c.req.valid("param").id, c.req.valid("json").name);
      return folder ? c.json(folder) : c.notFound();
    })
    .delete("/folders/:id", zValidator("param", z.object({ id })), async (c) => {
      const result = await service.deleteFolder(requestTarget(c), c.req.valid("param").id);
      if (result === "missing") return c.notFound();
      if (result === "not-empty") return c.json({ error: "文書やサブフォルダが入っているフォルダは削除できません。" }, 409);
      return c.json({ deleted: true });
    })
    .get("/trash", async (c) => c.json(await service.listDeleted(requestTarget(c))))
    .post("/trash/:id", zValidator("param", z.object({ id })), async (c) => {
      const entry = await service.restoreDocument(requestTarget(c), c.req.valid("param").id);
      return entry ? c.json(entry) : c.notFound();
    })
    .delete("/:id", zValidator("param", z.object({ id })), async (c) => {
      const deleted = await service.deleteDocument(requestTarget(c), c.req.valid("param").id);
      return deleted ? c.json({ deleted: true }) : c.notFound();
    })
    .post("/", zValidator("json", documentInput), async (c) => {
      const { folderId, title } = c.req.valid("json");
      const entry = await service.createDocument(requestTarget(c), folderId, title);
      return entry ? c.json(entry, 201) : c.notFound();
    })
    .put("/:id", zValidator("param", z.object({ id })), zValidator("json", saveInput), async (c) => {
      const { baseRevision, requestId, ...content } = c.req.valid("json");
      const result = await service.save(requestTarget(c), c.req.valid("param").id, baseRevision, requestId, content);
      if (result.status === "missing") return c.notFound();
      if (result.status === "moved") {
        return c.json({ error: `この文書は「${result.project.name}」へ移動されました。`, movedTo: result.project }, 404);
      }
      if (result.status === "request-mismatch") return c.json({ error: "保存要求IDが再利用されました。" }, 422);
      return c.json(result.entry, result.status === "conflict" ? 409 : 200);
    })
    .post("/:id/versions/restore", zValidator("param", z.object({ id })), zValidator("json", restoreInput), async (c) => {
      const { revision, source } = c.req.valid("json");
      const result = await service.restoreVersion(requestTarget(c), c.req.valid("param").id, revision, source);
      if (result.status !== "saved" && result.status !== "conflict") return c.notFound();
      return c.json(result.entry, result.status === "conflict" ? 409 : 201);
    })
    .post("/:id/versions", zValidator("param", z.object({ id })), zValidator("json", versionInput), async (c) => {
      const { revision, message } = c.req.valid("json");
      const result = await service.recordVersion(requestTarget(c), c.req.valid("param").id, revision, message);
      if (result === "missing") return c.notFound();
      if (result === "conflict") return c.json({ error: "別の画面で文書が更新されました。最新版を確認してください。" }, 409);
      if (result === "unchanged") return c.json({ recorded: false });
      await onVersion?.(requestTarget(c), c.req.valid("param").id, revision)
        .catch(() => console.error("文書の版を記録しましたが、AIの自動分析を登録できませんでした"));
      return c.json({ recorded: true }, 201);
    })
    .get("/:id/versions", zValidator("param", z.object({ id })),
      zValidator("query", z.object({ before: z.coerce.number().int().positive().max(2147483647).optional() })), async (c) => {
      const versions = await service.listVersions(requestTarget(c), c.req.valid("param").id, c.req.valid("query").before);
      if (!versions) return c.notFound();
      const items = versions.slice(0, documentHistoryPageSize);
      return c.json({ items, lookahead: versions[documentHistoryPageSize] });
    })
    .get("/:id/versions/:revision", zValidator("param", z.object({ id, revision: z.coerce.number().int().positive().max(2147483647) })), async (c) => {
      const { id, revision } = c.req.valid("param");
      const version = await service.getVersion(requestTarget(c), id, revision);
      return version ? c.json(version) : c.notFound();
    });
}
