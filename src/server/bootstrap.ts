import "server-only";
import { createMcp } from "./presentation/routes/mcp";
import { githubHooks } from "./presentation/routes/github-webhooks";
import {mcp,receive,session as agentSession,startAgents} from "./agent-bootstrap";
import { createAgentRoutes } from "./presentation/routes/ai-agents";
export {startAgents};
import { APIError } from "better-auth/api";

import { resolveLoginState } from "./application/auth/auth";
import { createDocumentService } from "./application/documents/documents";
import { createImageService } from "./application/images/images";
import { createInviteService } from "./application/invites/invites";
import { createProjectService } from "./application/projects/projects";
import { createWorkspaceAccess } from "./application/workspaces/access";
import { createWorkspaceService } from "./application/workspaces/workspaces";
import { auth, enabledProviders } from "./infrastructure/auth/auth";
import { documentRepository } from "./infrastructure/documents/documents";
import { createFileImageStorage } from "./infrastructure/images/file-storage";
import { imageRepository } from "./infrastructure/images/images";
import { invites } from "./infrastructure/invites/invites";
import { inviteTokenCipher } from "./infrastructure/invites/token-cipher";
import { projectRepository } from "./infrastructure/projects/projects";
import { workspaces } from "./infrastructure/workspaces/workspaces";
import { createApp } from "./presentation/app";
import { createDocumentRoutes } from "./presentation/routes/documents";
import { createInviteRoutes } from "./presentation/routes/invites";
import { createWorkspaceRoutes } from "./presentation/routes/workspaces";

// 画像の保存先を替えるときは、ImageStorage の別の実装をここで渡す。
const imageStorage = createFileImageStorage(process.env.IMAGE_STORAGE_DIR || ".data/images");
const workspaceAccess = createWorkspaceAccess(workspaces);

export const workspaceService = createWorkspaceService({
  repository: workspaces, access: workspaceAccess, invites, images: imageRepository, storage: imageStorage,
});
export const projectService = createProjectService(projectRepository, workspaceAccess);
export const documentService = createDocumentService(documentRepository, workspaceAccess, projectRepository);
export const inviteService = createInviteService({ repository: invites, workspaces, cipher: inviteTokenCipher, access: workspaceAccess });
const imageService = createImageService({ repository: imageRepository, storage: imageStorage, workspaces, access: workspaceAccess });

// API のルーティングと Better Auth の実装を結び付ける。
export const app = createApp(auth.handler, {
  mcp: createMcp(mcp, getLoginUser),
  github: githubHooks(receive),
  agents: createAgentRoutes(agentSession, getLoginUser),
  documents: createDocumentRoutes(documentService, getLoginUser, ({ userId, slug, projectId }, id, revision) =>
    agentSession({ actor: userId, slug, projectId }).onVersion(id, revision)),
  invites: createInviteRoutes(inviteService, getLoginUser),
  workspaces: createWorkspaceRoutes({
    workspaces: workspaceService, projects: projectService, invites: inviteService, images: imageService, getUser: getLoginUser,
  }),
});
export { enabledProviders };
export { OperationError } from "./application/workspaces/workspaces";
export { startDocumentSaveRequestCleanup } from "./infrastructure/documents/save-request-cleanup";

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
