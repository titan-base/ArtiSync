"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { discardDocumentDraftsAfterSignOut, listDocumentDrafts, notifyDocumentSignOut } from "@/lib/document-draft-storage";
import { SignOutDrafts, type DraftReview } from "./sign-out-drafts";

// 表示中はセッションを更新し、ログアウト操作を受け付ける。
export function SignOutButton({ ownerId, label = "ログアウト", redirectTo = "/login" }: {
  ownerId: string;
  label?: string;
  redirectTo?: string;
}) {
  authClient.useSession();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [review, setReview] = useState<DraftReview>();
  const [signedOut, setSignedOut] = useState(false);

  // 残っている下書きを読み直す。確かめられないときは、残っているかもしれないと伝える。
  function reviewDrafts() {
    let next: DraftReview;
    try {
      next = listDocumentDrafts(ownerId);
    } catch {
      next = { drafts: [], unreadable: 0, unavailable: true };
    }
    const found = next.unavailable || next.drafts.length > 0 || next.unreadable > 0;
    setReview(found ? next : undefined);
    return found;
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
        onClick={() => { if (!reviewDrafts()) void signOut(); }}
      >
        {isSigningOut ? "ログアウト中…" : label}
      </button>
      {review && !signedOut && (
        <SignOutDrafts review={review} disabled={isSigningOut} onChange={reviewDrafts} onDiscardAll={() => void signOut(true)} />
      )}
      {errorMessage && <p role="alert">{errorMessage}</p>}
      {signedOut && <a href={redirectTo} className="underline">ログイン画面へ</a>}
    </div>
  );
}
