"use client";

import { useRouter } from "next/navigation";
import { requestApi } from "@/lib/api";
import { useAction } from "@/lib/use-action";

// 違うアカウントのまま参加しないよう、ボタンを押したときだけ参加する。
export function AcceptInvite({ token, requiresApproval }: { token: string; requiresApproval: boolean }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <div className="actions">
      <button type="button" disabled={pending} onClick={() => void run(async () => {
        const result = await requestApi<{ status: "joined"; slug: string } | { status: "pending" }>(
          `/invites/${encodeURIComponent(token)}/accept`, { method: "POST", json: {} });
        if (result.status === "joined") window.location.replace(`/w/${result.slug}`);
        else router.refresh();
      })}>{pending ? "処理中…" : requiresApproval ? "参加を申請する" : "参加する"}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
