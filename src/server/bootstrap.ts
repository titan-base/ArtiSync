import "server-only";
import { createIdeaService } from "./application/ideas/projects";
import { personalProjects } from "./infrastructure/ideas/projects";
import { createIdeaRoutes } from "./presentation/routes/ideas";
import { APIError } from "better-auth/api";

import { resolveLoginState } from "./application/auth/auth";
import { auth, enabledProviders } from "./infrastructure/auth/auth";
import { createApp } from "./presentation/app";
import { createDocumentService } from "./application/documents/documents";
import { personalDocuments } from "./infrastructure/documents/documents";
import { createDocumentRoutes } from "./presentation/routes/documents";

// API のルーティングと Better Auth の実装を結び付ける。
export const documentService = createDocumentService(personalDocuments);

export const ideaService = createIdeaService(personalProjects);
export const app = createApp(
  auth.handler,
  createDocumentRoutes(documentService, getDocumentOwner),
  createIdeaRoutes(ideaService, getDocumentOwner),
);
export async function getIdeaUser(headers: Headers) {
  const { state, session } = await resolveRequestLogin(headers);
  return state === "ready" ? session?.user : undefined;
}
export { enabledProviders };
export { startDocumentSaveRequestCleanup } from "./infrastructure/documents/save-request-cleanup";

export async function getDocumentOwner(headers: Headers) {
  const { state, session } = await resolveRequestLogin(headers);
  return state === "ready" ? session?.user.id ?? null : null;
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
