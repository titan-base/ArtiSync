import { Hono } from "hono";
import { createAuthRoutes } from "./routes/auth";
import type { createDocumentRoutes } from "./routes/documents";
import type { createInviteRoutes } from "./routes/invites";
import type { createWorkspaceRoutes } from "./routes/workspaces";

// 共通の API プレフィックスと機能別ルートを設定する。
export function createApp(handleAuth: (request: Request) => Promise<Response>, routes: {
  documents: ReturnType<typeof createDocumentRoutes>;
  mcp?: Hono;
  github?: Hono;
  agents?: ReturnType<typeof import("./routes/ai-agents").createAgentRoutes>;
  invites: ReturnType<typeof createInviteRoutes>;
  workspaces: ReturnType<typeof createWorkspaceRoutes>;
}) {
  const app = new Hono().basePath("/api");

  app.get("/health", (c) => c.json({ status: "ok" }));
  app.route("/auth", createAuthRoutes(handleAuth));
  if (routes.mcp) app.route("/mcp", routes.mcp);
  if (routes.github) app.route("/webhooks/github", routes.github);
  // workspaces のルートと重なるため、より長いパスを先に登録する。
  app.route("/workspaces/:slug/projects/:projectId/documents", routes.documents);
  if (routes.agents) app.route("/workspaces/:slug/projects/:projectId/ai", routes.agents);
  app.route("/workspaces", routes.workspaces);
  app.route("/invites", routes.invites);
  return app;
}
