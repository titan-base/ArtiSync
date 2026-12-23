import { InviteLinks } from "@/features/invites/components/invite-links";
import { JoinRequests } from "@/features/invites/components/join-requests";
import { DeleteTeam } from "@/features/workspaces/components/delete-team";
import { MemberList } from "@/features/workspaces/components/member-list";
import { TeamInfo } from "@/features/workspaces/components/team-info";
import { assignableRoles, isManager, roleLabels } from "@/features/workspaces/roles";
import { inviteService, workspaceService } from "@/server/bootstrap";

// チームの管理画面。ルートの暫定画面と、チームの設定画面の両方で使う。
export async function TeamSettings({ userId, slug }: { userId: string; slug: string }) {
  const team = await workspaceService.get(userId, slug);
  const manager = isManager(team.role);
  const [members, requests, links] = await Promise.all([
    workspaceService.listMembers(userId, slug),
    manager ? inviteService.listRequests(userId, slug) : [],
    manager ? inviteService.list(userId, slug) : [],
  ]);

  return (
    <div key={slug} className="grid gap-4">
      {manager && <TeamInfo key={team.name} slug={slug} name={team.name} iconId={team.iconId} />}
      {manager && <JoinRequests slug={slug} roles={assignableRoles(team.role).map((role) => ({ value: role, label: roleLabels[role] }))}
        requests={requests.map(({ id, name, email, emailVerified }) => ({ id, name, email, emailVerified }))} />}
      <MemberList slug={slug} role={team.role} memberId={team.memberId}
        members={members.map(({ id, name, email, role }) => ({ id, name, email, role }))} />
      {manager && <InviteLinks slug={slug} links={links.map(({ id, email, expiresAt, active }) => ({ id, email, expiresAt, active }))} />}
      {team.role === "owner" && <DeleteTeam slug={slug} name={team.name} />}
    </div>
  );
}
