import "server-only";

import { resolveLoginState } from "./application/auth/auth";
import { auth, enabledProviders } from "./infrastructure/auth/auth";
import { createApp } from "./presentation/app";
import { createDocumentService } from "./application/documents/documents";
import { personalDocuments } from "./infrastructure/documents/documents";
import { createDocumentRoutes } from "./presentation/routes/documents";

// API のルーティングと Better Auth の実装を結び付ける。
export const documentService = createDocumentService(personalDocuments);
export const app = createApp(auth.handler, createDocumentRoutes(documentService, getDocumentOwner));
export { enabledProviders };

export async function getDocumentOwner(headers: Headers) {
  const session = await auth.api.getSession({ headers });
  if (!session || (await auth.api.listPasskeys({ headers })).length === 0) return null;
  return session.user.id;
}

// ログイン状態の判定に Better Auth の確認処理を渡す。
export function getLoginState(headers: Headers) {
  return resolveLoginState({
    hasSession: async () => Boolean(await auth.api.getSession({ headers })),
    hasPasskey: async () => (await auth.api.listPasskeys({ headers })).length > 0,
  });
}
