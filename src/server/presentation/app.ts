import { Hono } from "hono";
import { createAuthRoutes } from "./routes/auth";
import type { createDocumentRoutes } from "./routes/documents";
import type { createWorkspaceRoutes } from "./routes/workspaces";

// 共通の API プレフィックスと機能別ルートを設定する。
export function createApp(handleAuth: (request: Request) => Promise<Response>, routes: {
  documents: ReturnType<typeof createDocumentRoutes>;
  workspaces: ReturnType<typeof createWorkspaceRoutes>;
}) {
  const app = new Hono().basePath("/api");

  app.get("/health", (c) => c.json({ status: "ok" }));
  app.route("/auth", createAuthRoutes(handleAuth));
  // workspaces のルートと重なるため、より長いパスを先に登録する。
  app.route("/workspaces/:slug/projects/:projectId/documents", routes.documents);
  app.route("/workspaces", routes.workspaces);
  return app;
}
