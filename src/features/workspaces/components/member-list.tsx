"use client";

import { useRouter } from "next/navigation";
import type { WorkspaceRole } from "@/server/domain/workspaces/workspaces";
import { dangerButton, panel, secondaryButton, textInput } from "@/components/ui/styles";
import { requestApi, workspaceApiPath } from "@/lib/api";
import { useAction } from "@/lib/use-action";
import { assignableRoles, isManager, roleLabels } from "../roles";

export type MemberItem = { id: string; name: string; email?: string; role: WorkspaceRole };

export function MemberList({ slug, role, memberId, members }: {
  slug: string;
  role: WorkspaceRole;
  memberId: string;
  members: MemberItem[];
}) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const path = (id: string, suffix = "") => workspaceApiPath(slug, `/members/${encodeURIComponent(id)}${suffix}`);
  const isLastOwner = role === "owner" && members.filter((member) => member.role === "owner").length === 1;

  async function update(action: () => Promise<unknown>, question?: string) {
    if (question && !window.confirm(question)) return;
    await run(action);
    // 失敗したときも、ほかの人の変更を反映するために読み直す。
    router.refresh();
  }

  return (
    <section aria-labelledby="team-members" className={panel}>
      <h3 id="team-members" className="mb-3 font-semibold">メンバー（{members.length}人）</h3>
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      <ul className="divide-y divide-slate-200 text-sm">
        {members.map((member) => {
          const self = member.id === memberId;
          const manageable = isManager(role) && (role === "owner" || member.role !== "owner");
          return (
            <li key={member.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-40 grow">
                <p className="break-all font-medium">{member.name}{self && "（自分）"}</p>
                {member.email && <p className="break-all text-xs text-slate-500">{member.email}</p>}
              </div>
              {manageable ? (
                <select aria-label={`${member.name}のロール`} value={member.role} disabled={pending || (self && isLastOwner)} className={textInput}
                  onChange={(event) => {
                    const next = event.target.value as WorkspaceRole;
                    void update(() => requestApi(path(member.id), { method: "PATCH", json: { role: next } }),
                      self || next === "owner" ? `${self ? "自分" : member.name}のロールを ${next} に変えますか？` : undefined);
                  }}>
                  {assignableRoles(role).map((item) => <option key={item} value={item}>{roleLabels[item]}</option>)}
                </select>
              ) : <span className="text-slate-600">{roleLabels[member.role]}</span>}
              {role === "owner" && !self && <button type="button" disabled={pending} className={secondaryButton}
                onClick={() => void update(() => requestApi(path(member.id, "/transfer"), { method: "POST", json: {} }),
                  `${member.name}に owner の権利を譲りますか？\n自分は admin になります。`)}>owner を譲る</button>}
              {manageable && !self && <button type="button" disabled={pending} className={dangerButton}
                onClick={() => void update(() => requestApi(path(member.id), { method: "DELETE" }),
                  `${member.name}をチームから外しますか？\n有効な招待リンクが残っていると、また参加を申請できます。`)}>外す</button>}
              {self && <button type="button" disabled={pending || isLastOwner} className={dangerButton}
                title={isLastOwner ? "最後の owner は抜けられません" : undefined}
                onClick={() => {
                  if (!window.confirm("このチームを抜けますか？")) return;
                  void run(async () => {
                    await requestApi(path("me"), { method: "DELETE" });
                    router.replace("/");
                    router.refresh();
                  });
                }}>チームを抜ける</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
