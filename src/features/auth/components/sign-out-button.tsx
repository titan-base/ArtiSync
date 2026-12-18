"use client";

import { useState } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { discardDocumentDraftsAfterSignOut, documentDraftKeys, latestDocumentDraftPath, notifyDocumentSignOut } from "@/lib/document-draft-storage";

// 表示中はセッションを更新し、ログアウト操作を受け付ける。
export function SignOutButton({ ownerId, label = "ログアウト", redirectTo = "/login" }: {
  ownerId: string;
  label?: string;
  redirectTo?: string;
}) {
  authClient.useSession();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [returnPath, setReturnPath] = useState<string>();
  const [signedOut, setSignedOut] = useState(false);

  function requestSignOut() {
    try {
      const keys = documentDraftKeys(ownerId);
      if (!keys.length) {
        void signOut();
        return;
      }
      setReturnPath(latestDocumentDraftPath(ownerId, keys) ?? "/");
    } catch {
      setReturnPath("/");
    }
  }

  async function signOut(discard = false) {
    setIsSigningOut(true);
    setErrorMessage("");

    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error("Sign-out failed");

    } catch {
      setErrorMessage("ログアウトできませんでした。もう一度お試しください。");
      setIsSigningOut(false);
      return;
    }
    if (discard) {
      try {
        if (discardDocumentDraftsAfterSignOut(ownerId) === "unavailable") {
          window.alert("ログアウトしました。ブラウザーの保存領域にアクセスできず、保存済みの下書きを消去できたか確認できませんでした。");
        }
      } catch {
        setSignedOut(true);
        setErrorMessage("ログアウトしましたが、このブラウザーの下書きを消去できませんでした。");
        return;
      }
    } else {
      try { notifyDocumentSignOut(ownerId); } catch { /* Other tabs still check their session. */ }
    }
    window.location.replace(redirectTo);
  }

  return (
    <div>
      <button
        type="button"
        className="cursor-pointer rounded-md border px-4 py-2 font-medium disabled:cursor-default disabled:opacity-60"
        disabled={isSigningOut}
        onClick={requestSignOut}
      >
        {isSigningOut ? "ログアウト中…" : label}
      </button>
      {returnPath && !signedOut && (
        <section aria-label="ログアウト前の下書き確認" className="mt-3 grid gap-2 rounded-md border p-3 text-sm">
          <p>このブラウザーに未保存の下書きがあります。</p>
          <Link href={returnPath} className="underline">編集に戻る</Link>
          <button type="button" disabled={isSigningOut} onClick={() => void signOut(true)} className="text-left text-rose-700">
            下書きを破棄してログアウト
          </button>
        </section>
      )}
      {errorMessage && <p role="alert">{errorMessage}</p>}
      {signedOut && <a href={redirectTo} className="underline">ログイン画面へ</a>}
    </div>
  );
}
