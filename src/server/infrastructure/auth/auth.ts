import "server-only";

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { passkey } from "@better-auth/passkey";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { db } from "@/db";
import { ensurePersonalWorkspace } from "../workspaces/personal-workspace";
import { membershipLimit, organizationPlugin } from "./organization";

function oauthCredentials(clientId?: string, clientSecret?: string) {
  return clientId && clientSecret ? { clientId, clientSecret, disableImplicitSignUp: true } : undefined;
}

// 認証情報が揃っているプロバイダーだけ有効にする。
const google = oauthCredentials(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
const github = oauthCredentials(process.env.GITHUB_CLIENT_ID, process.env.GITHUB_CLIENT_SECRET);
export const enabledProviders = { google: Boolean(google), github: Boolean(github) };
// Drizzle にセッション、OAuth アカウント、パスキーを保存する。
export const auth = betterAuth({
  // チームの削除などで、途中まで消えた状態を残さない。
  database: drizzleAdapter(db, { provider: "pg", transaction: true }),
  // プラグインは件数を指定せずにメンバーを読み、owner を数える。既定の 100 件では、残りの owner を見落とす。
  advanced: { database: { defaultFindManyLimit: membershipLimit } },
  // 描画時の GET は読み取りにし、更新は Cookie を受け取れるクライアントに任せる。
  session: { deferSessionRefresh: true },
  emailAndPassword: { enabled: false },
  socialProviders: {
    ...(google ? { google } : {}),
    ...(github ? { github } : {}),
  },
  databaseHooks: {
    user: { create: { after: async ({ id }) => ensurePersonalWorkspace(id) } },
  },
  hooks: {
    // プラグインの API はパスキーの確認もアプリのルールも通らないため、外からは使わせない。
    // アプリは application 層で権限を確かめてから、サーバー内で auth.api を呼ぶ（このとき request はない）。
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.request && ctx.path.startsWith("/organization/")) throw new APIError("NOT_FOUND");
    }),
  },
  plugins: [
    // ユーザー名を入力せずに見つけられるパスキーを登録する。
    passkey({
      rpName: "ArtiSync",
      authenticatorSelection: { residentKey: "required" },
    }),
    organizationPlugin,
  ],
});
