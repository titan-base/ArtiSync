import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { documentHistoryPageSize, maxDocumentBytes, type createDocumentService } from "../../application/documents/documents";

const maxBodyBytes = 2 * 1024 * 1024;
// JSON encodes a control byte as six ASCII bytes. Reserve space for the title and save metadata.
const maxSaveBytes = maxDocumentBytes * 6 + 4096;
function requestLimit(maxSize: number, error: string) {
  return {
    maxSize, error,
    middleware: bodyLimit({ maxSize, onError: (c) => c.json({ error }, 413) }),
  };
}
const defaultLimit = requestLimit(maxBodyBytes, "リクエスト本文は2 MiBまでです。");
const saveLimit = requestLimit(maxSaveBytes, "保存リクエストのサイズが上限を超えています。");
const id = z.uuid();
const title = z.string().trim().min(1).max(120).refine((value) => !value.includes("\u0000"));
const nameInput = z.object({ name: title });
const folderInput = nameInput.extend({ parentId: id });
const documentInput = z.object({ folderId: id, title });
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
const placementInput = z.object({ parentId: id.nullable(), beforeId: id.optional() });

export function createDocumentRoutes(
  service: ReturnType<typeof createDocumentService>,
  getOwner: (headers: Headers) => Promise<string | null>,
) {
  const routes = new Hono<{ Variables: { ownerId: string } }>();
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const ownerId = await getOwner(c.req.raw.headers);
    if (!ownerId) return c.json({ error: "ログインが必要です。" }, 401);
    c.set("ownerId", ownerId);
    await next();
  });

  const authUrl = process.env.BETTER_AUTH_URL;
  const authOrigin = authUrl ? new URL(authUrl).origin : undefined;
  routes.use("*", async (c, next) => {
    const { method, url } = c.req;
    const expectsJson = method === "POST" || method === "PUT" || method === "PATCH";
    if (!expectsJson && method !== "DELETE") return next();
    const origin = c.req.header("origin");
    const secFetchSite = c.req.header("sec-fetch-site");
    const forbidden = origin === undefined
      ? secFetchSite !== undefined && secFetchSite !== "same-origin" && secFetchSite !== "none"
      : origin !== (authOrigin ?? new URL(url).origin);
    if (forbidden) {
      return c.json({ error: "許可されていないオリジンです。" }, 403);
    }
    const mediaType = c.req.header("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (expectsJson && mediaType !== "application/json") {
      return c.json({ error: "Content-Type に application/json を指定してください。" }, 415);
    }
    const limit = method === "PUT" ? saveLimit : defaultLimit;
    const length = c.req.header("content-length");
    if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit.maxSize)) {
      return c.json({ error: limit.error }, 413);
    }
    const { body, headers: rawHeaders, signal } = c.req.raw;
    if (body) {
      // Pass the stream explicitly because Next.js can wrap the incoming Request.
      const headers = new Headers(rawHeaders);
      // Force bodyLimit to count the stream even if the declared length looks safe.
      headers.delete("content-length");
      const init = { method, headers, body, signal, duplex: "half" };
      c.req.raw = new Request(url, init);
    }
    return limit.middleware(c, next);
  });

  return routes
    .get("/", async (c) => c.json(await service.list(c.get("ownerId"))))
    .post("/contents", zValidator("json", z.object({ ids: z.array(id).min(1).max(100) })), async (c) => {
      return c.json(await service.loadContents(c.get("ownerId"), c.req.valid("json").ids));
    })
    .post("/vaults", zValidator("json", nameInput), async (c) => {
      const vault = await service.createVault(c.get("ownerId"), c.req.valid("json").name);
      return c.json(vault, 201);
    })
    .patch("/placement/:kind/:id", zValidator("param", z.object({ kind: z.enum(["folders", "entries"]), id })),
      zValidator("json", placementInput), async (c) => {
        const { kind, id } = c.req.valid("param");
        const changes = await service.move(c.get("ownerId"), kind, id, c.req.valid("json"));
        return changes ? c.json(changes) : c.json({ error: "移動先または並び順を指定できません。" }, 409);
      })
    .post("/folders", zValidator("json", folderInput), async (c) => {
      const { parentId, name } = c.req.valid("json");
      const folder = await service.createFolder(c.get("ownerId"), parentId, name);
      return folder ? c.json(folder, 201) : c.notFound();
    })
    .patch("/folders/:id", zValidator("param", z.object({ id })), zValidator("json", nameInput), async (c) => {
      const folder = await service.renameFolder(c.get("ownerId"), c.req.valid("param").id, c.req.valid("json").name);
      return folder ? c.json(folder) : c.notFound();
    })
    .delete("/folders/:id", zValidator("param", z.object({ id })), async (c) => {
      const result = await service.deleteFolder(c.get("ownerId"), c.req.valid("param").id);
      if (result === "missing") return c.notFound();
      if (result === "not-empty") return c.json({ error: "文書やサブフォルダが入っているフォルダは削除できません。" }, 409);
      return c.json({ deleted: true });
    })
    .get("/trash", async (c) => c.json(await service.listDeleted(c.get("ownerId"))))
    .post("/trash/:id", zValidator("param", z.object({ id })), zValidator("json", z.object({ vaultId: id.optional() })), async (c) => {
      const entry = await service.restoreDocument(c.get("ownerId"), c.req.valid("param").id, c.req.valid("json").vaultId);
      return entry ? c.json(entry) : c.notFound();
    })
    .delete("/:id", zValidator("param", z.object({ id })), async (c) => {
      const deleted = await service.deleteDocument(c.get("ownerId"), c.req.valid("param").id);
      return deleted ? c.json({ deleted: true }) : c.notFound();
    })
    .post("/", zValidator("json", documentInput), async (c) => {
      const { folderId, title } = c.req.valid("json");
      const entry = await service.createDocument(c.get("ownerId"), folderId, title);
      return entry ? c.json(entry, 201) : c.notFound();
    })
    .put("/:id", zValidator("param", z.object({ id })), zValidator("json", saveInput), async (c) => {
      const { baseRevision, requestId, ...content } = c.req.valid("json");
      const result = await service.save(c.get("ownerId"), c.req.valid("param").id, baseRevision, requestId, content);
      if (result.status === "missing") return c.notFound();
      if (result.status === "request-mismatch") return c.json({ error: "保存要求IDが再利用されました。" }, 422);
      return c.json(result.entry, result.status === "conflict" ? 409 : 200);
    })
    .post("/:id/versions/restore", zValidator("param", z.object({ id })), zValidator("json", restoreInput), async (c) => {
      const { revision, source } = c.req.valid("json");
      const result = await service.restoreVersion(c.get("ownerId"), c.req.valid("param").id, revision, source);
      if (result.status !== "saved" && result.status !== "conflict") return c.notFound();
      return c.json(result.entry, result.status === "conflict" ? 409 : 201);
    })
    .post("/:id/versions", zValidator("param", z.object({ id })), zValidator("json", versionInput), async (c) => {
      const { revision, message } = c.req.valid("json");
      const result = await service.recordVersion(c.get("ownerId"), c.req.valid("param").id, revision, message);
      if (result === "missing") return c.notFound();
      if (result === "conflict") return c.json({ error: "別の画面で文書が更新されました。最新版を確認してください。" }, 409);
      if (result === "unchanged") return c.json({ recorded: false });
      return c.json({ recorded: true }, 201);
    })
    .get("/:id/versions", zValidator("param", z.object({ id })),
      zValidator("query", z.object({ before: z.coerce.number().int().positive().max(2147483647).optional() })), async (c) => {
      const versions = await service.listVersions(c.get("ownerId"), c.req.valid("param").id, c.req.valid("query").before);
      if (!versions) return c.notFound();
      const items = versions.slice(0, documentHistoryPageSize);
      return c.json({ items, lookahead: versions[documentHistoryPageSize] });
    })
    .get("/:id/versions/:revision", zValidator("param", z.object({ id, revision: z.coerce.number().int().positive().max(2147483647) })), async (c) => {
      const { id, revision } = c.req.valid("param");
      const version = await service.getVersion(c.get("ownerId"), id, revision);
      return version ? c.json(version) : c.notFound();
    });
}
