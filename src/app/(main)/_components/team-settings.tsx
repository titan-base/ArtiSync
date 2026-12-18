import { DeleteTeam } from "@/features/workspaces/components/delete-team";
import { MemberList } from "@/features/workspaces/components/member-list";
import { workspaceService } from "@/server/bootstrap";

// チームの管理画面。ルートの暫定画面と、チームの設定画面の両方で使う。
export async function TeamSettings({ userId, slug }: { userId: string; slug: string }) {
  const team = await workspaceService.get(userId, slug);
  const members = await workspaceService.listMembers(userId, slug);

  return (
    <div key={slug} className="grid gap-4">
      <MemberList slug={slug} role={team.role} memberId={team.memberId}
        members={members.map(({ id, name, email, role }) => ({ id, name, email, role }))} />
      {team.role === "owner" && <DeleteTeam slug={slug} name={team.name} />}
    </div>
  );
}
