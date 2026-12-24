"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { withNextPath } from "@/lib/next-path";

const socialProviders = [
  { id: "google", name: "Google" },
  { id: "github", name: "GitHub" },
] as const;

type Provider = typeof socialProviders[number]["id"];

// ログインと新規登録で OAuth ボタンを共有する。
export function AuthForm({ providers, oauthFailed, mode, next }: {
  providers: Record<Provider, boolean>;
  oauthFailed: boolean;
  mode: "login" | "register";
  // 認証が終わったあとに戻るパス。
  next: string;
}) {
  const isRegistration = mode === "register";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(oauthFailed ? "認証を完了できませんでした。もう一度お試しください。" : "");

  async function signIn(method: Provider | "passkey") {
    setBusy(true);
    setError("");
    try {
      if (method === "passkey") {
        const result = await authClient.signIn.passkey();
        if (result.error || !result.data) throw new Error("Passkey sign-in failed");
        window.location.replace(next);
        return;
      }

      const result = await authClient.signIn.social({
        provider: method,
        callbackURL: withNextPath("/login", next),
        errorCallbackURL: withNextPath(isRegistration ? "/register" : "/login", next),
        requestSignUp: isRegistration,
      });
      if (result.error || !result.data) throw new Error("OAuth sign-in failed");
    } catch {
      setError(method === "passkey"
        ? "パスキーでログインできませんでした。登録済みのパスキーを選ぶか、Google・GitHubでお試しください。"
                : isRegistration
          ? "新規登録を開始できませんでした。もう一度お試しください。"
          : "ログインを開始できませんでした。もう一度お試しください。");
      setBusy(false);
    }
  }

  return (
    <div className="actions">
      {socialProviders.map(({ id, name }) => (
        <button key={id} type="button" disabled={busy || !providers[id]} onClick={() => void signIn(id)}>
          {name}で続ける{providers[id] ? "" : "（未設定）"}
        </button>
      ))}
      {!isRegistration && (
        <button type="button" className="secondary" disabled={busy} onClick={() => void signIn("passkey")}>
          パスキーでログイン
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
