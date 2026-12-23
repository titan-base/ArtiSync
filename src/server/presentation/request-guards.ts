import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { OperationError, type Actor, type OperationErrorKind } from "../application/workspaces/workspaces";

export type RequestUser = { id: string; email: string; emailVerified: boolean };
export type GetRequestUser = (headers: Headers) => Promise<RequestUser | null>;
export type UserEnv = { Variables: { user: RequestUser } };
export type RequestLimit = ReturnType<typeof requestLimit>;

export function requestLimit(maxSize: number, error: string) {
  return {
    maxSize, error,
    middleware: bodyLimit({ maxSize, onError: (c) => c.json({ error }, 413) }),
  };
}

export const defaultLimit = requestLimit(2 * 1024 * 1024, "リクエスト本文は2 MiBまでです。");

// 名前に使う 1〜120 文字の文字列。
export const nameField = z.string().trim().min(1).max(120).refine((value) => !value.includes("\u0000"));

// 下書きの復旧などを除き、応答はキャッシュさせない。ログインしていなければ 401 を返す。
export function requireUser(getUser: GetRequestUser): MiddlewareHandler<UserEnv> {
  return async (c, next) => {
    c.header("Cache-Control", "no-store");
    const user = await getUser(c.req.raw.headers);
    if (!user) return c.json({ error: "ログインが必要です。" }, 401);
    c.set("user", user);
    await next();
  };
}

// 書き込みについて、オリジン・Content-Type・本文の大きさを確かめる。
export function guardMutations({ limitFor = () => defaultLimit, acceptsMediaType = (type) => type === "application/json",
  mediaTypeError = "Content-Type に application/json を指定してください。" }: {
  limitFor?: (method: string) => RequestLimit;
  acceptsMediaType?: (mediaType: string | undefined) => boolean;
  mediaTypeError?: string;
} = {}): MiddlewareHandler {
  const authUrl = process.env.BETTER_AUTH_URL;
  const authOrigin = authUrl ? new URL(authUrl).origin : undefined;
  return async (c, next) => {
    const { method, url } = c.req;
    const expectsBody = method === "POST" || method === "PUT" || method === "PATCH";
    if (!expectsBody && method !== "DELETE") return next();
    const origin = c.req.header("origin");
    const secFetchSite = c.req.header("sec-fetch-site");
    const forbidden = origin === undefined
      ? secFetchSite !== undefined && secFetchSite !== "same-origin" && secFetchSite !== "none"
      : origin !== (authOrigin ?? new URL(url).origin);
    if (forbidden) {
      return c.json({ error: "許可されていないオリジンです。" }, 403);
    }
    const mediaType = c.req.header("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (expectsBody && !acceptsMediaType(mediaType)) return c.json({ error: mediaTypeError }, 415);
    const limit = limitFor(method);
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
  };
}

const statuses = { "not-found": 404, forbidden: 403, conflict: 409, invalid: 400 } as const satisfies Record<OperationErrorKind, number>;

// application 層が投げた失敗を、理由付きの応答に変える。
export function handleOperationError(error: Error, c: Context) {
  if (error instanceof OperationError) return c.json({ error: error.message }, statuses[error.kind]);
  // 壊れた JSON など、Hono が受け付けなかったリクエスト。サーバーの障害としては扱わない。
  if (error instanceof HTTPException && error.status < 500) {
    return c.json({ error: "リクエストの形式が正しくありません。" }, error.status);
  }
  console.error("Request failed", error);
  return c.json({ error: "操作を完了できませんでした。もう一度お試しください。" }, 500);
}

export function requestActor(c: Context<UserEnv>): Actor {
  return { userId: c.get("user").id, headers: c.req.raw.headers };
}
