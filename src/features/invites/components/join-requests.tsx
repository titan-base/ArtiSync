"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { dangerButton, panel, primaryButton, textInput } from "@/components/ui/styles";
import { requestApi, workspaceApiPath } from "@/lib/api";
import { useAction } from "@/lib/use-action";

export type JoinRequestItem = { id: string; name: string; email: string; emailVerified: boolean };

export function JoinRequests({ slug, requests, roles }: {
  slug: string;
  requests: JoinRequestItem[];
  // 承認する人が選べるロール。
  roles: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Record<string, string>>({});
  const { pending, error, run } = useAction();

  async function decide(action: () => Promise<unknown>) {
    await run(action);
    router.refresh();
  }

  return (
    <section aria-labelledby="join-requests" className={panel}>
      <h3 id="join-requests" className="mb-3 font-semibold">参加の申請（{requests.length}件）</h3>
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      {requests.length ? <ul className="divide-y divide-slate-200 text-sm">
        {requests.map((request) => {
          const role = selected[request.id] ?? "member";
          const path = workspaceApiPath(slug, `/join-requests/${request.id}`);
          return (
            <li key={request.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-40 grow">
                <p className="break-all font-medium">{request.name}</p>
                <p className="break-all text-xs text-slate-500">{request.email}</p>
                {/* 他人のアドレスを名乗っているかもしれないので、承認する人に知らせる。 */}
                {!request.emailVerified && <p className="text-xs font-medium text-amber-800">メールアドレス未確認。本人か確かめてから承認してください。</p>}
              </div>
              <select aria-label={`${request.name}を迎えるロール`} value={role} disabled={pending} className={textInput}
                onChange={(event) => setSelected((previous) => ({ ...previous, [request.id]: event.target.value }))}>
                {roles.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
              <button type="button" disabled={pending} className={primaryButton}
                onClick={() => void decide(() => requestApi(`${path}/approve`, { method: "POST", json: { role } }))}>承認</button>
              <button type="button" disabled={pending} className={dangerButton}
                onClick={() => void decide(() => requestApi(path, { method: "DELETE" }))}>却下</button>
            </li>
          );
        })}
      </ul> : <p className="text-sm text-slate-600">承認待ちの申請はありません。</p>}
    </section>
  );
}
