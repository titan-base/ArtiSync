import "server-only";
import { APIError } from "better-auth/api";

import { resolveLoginState } from "./application/auth/auth";
import { createDocumentService } from "./application/documents/documents";
import { createProjectService } from "./application/projects/projects";
import { createWorkspaceAccess } from "./application/workspaces/access";
import { createWorkspaceService } from "./application/workspaces/workspaces";
import { auth, enabledProviders } from "./infrastructure/auth/auth";
import { personalDocuments } from "./infrastructure/documents/documents";
import { projectRepository } from "./infrastructure/projects/projects";
import { workspaces } from "./infrastructure/workspaces/workspaces";
import { createApp } from "./presentation/app";
import { createDocumentRoutes } from "./presentation/routes/documents";
import { createWorkspaceRoutes } from "./presentation/routes/workspaces";

const workspaceAccess = createWorkspaceAccess(workspaces);

export const workspaceService = createWorkspaceService({ repository: workspaces, access: workspaceAccess });
export const projectService = createProjectService(projectRepository, workspaceAccess);
export const documentService = createDocumentService(personalDocuments);

// API のルーティングと Better Auth の実装を結び付ける。
export const app = createApp(auth.handler, {
  documents: createDocumentRoutes(documentService, getDocumentOwner),
  workspaces: createWorkspaceRoutes({ workspaces: workspaceService, projects: projectService, getUser: getLoginUser }),
});
export { enabledProviders };
export { OperationError } from "./application/workspaces/workspaces";
export { startDocumentSaveRequestCleanup } from "./infrastructure/documents/save-request-cleanup";

export async function getDocumentOwner(headers: Headers) {
  const { state, session } = await resolveRequestLogin(headers);
  return state === "ready" ? session?.user.id ?? null : null;
}

// パスキーの登録まで済ませたユーザーだけを返す。
export async function getLoginUser(headers: Headers) {
  const { state, session } = await resolveRequestLogin(headers);
  if (state !== "ready" || !session) return null;
  const { id, name, email, emailVerified } = session.user;
  return { id, name, email, emailVerified };
}

// ログイン状態の判定に Better Auth の確認処理を渡す。
export async function getLoginState(headers: Headers) {
  return (await resolveRequestLogin(headers)).state;
}

async function resolveRequestLogin(headers: Headers) {
  const session = await auth.api.getSession({ headers });
  try {
    const state = await resolveLoginState({
      hasSession: async () => Boolean(session),
      hasPasskey: async () => (await auth.api.listPasskeys({ headers })).length > 0,
    });
    return { state, session };
  } catch (error) {
    if (error instanceof APIError && error.statusCode === 401) {
      return { state: "signed-out" as const, session: null };
    }
    throw error;
  }
}
