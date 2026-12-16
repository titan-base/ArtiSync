import { Hono } from "hono";
import { createAuthRoutes } from "./routes/auth";
import type { createDocumentRoutes } from "./routes/documents";

// 共通の API プレフィックスと機能別ルートを設定する。
export function createApp(
  handleAuth: (request: Request) => Promise<Response>,
  documentRoutes: ReturnType<typeof createDocumentRoutes>,
) {
  const app = new Hono().basePath("/api");

  app.get("/health", (c) => c.json({ status: "ok" }));
  app.route("/auth", createAuthRoutes(handleAuth));
  app.route("/documents", documentRoutes);
  return app;
}
