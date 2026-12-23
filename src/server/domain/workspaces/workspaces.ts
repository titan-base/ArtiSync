export const workspaceRoles = ["owner", "admin", "member", "observer"] as const;
export type WorkspaceRole = typeof workspaceRoles[number];
export type WorkspaceKind = "personal" | "team";

export type Workspace = {
  id: string;
  slug: string;
  name: string;
  kind: WorkspaceKind;
  iconId: string | null;
};
export type WorkspaceMembership = { workspace: Workspace; memberId: string; userId: string; role: WorkspaceRole };
export type WorkspaceMember = { id: string; userId: string; name: string; email: string; role: WorkspaceRole };

// 操作する本人。プラグインの API が本人を確かめるのに使うヘッダーも持つ。
export type Actor = { userId: string; headers: Headers };

export function isWorkspaceRole(value: string): value is WorkspaceRole {
  return (workspaceRoles as readonly string[]).includes(value);
}

export function canEditContent(role: WorkspaceRole) {
  return role !== "observer";
}

// チーム情報の変更、招待、メンバーとロールの管理、プロジェクトの削除。
export function canManageTeam(role: WorkspaceRole) {
  return role === "owner" || role === "admin";
}

export function isOwner(role: WorkspaceRole) {
  return role === "owner";
}

// owner を降格させたり外したりできるのは owner だけ。
export function canManageMember(actor: WorkspaceRole, target: WorkspaceRole) {
  return isOwner(actor) || (canManageTeam(actor) && !isOwner(target));
}

// owner にできるのも owner だけ。
export function canAssignRole(actor: WorkspaceRole, next: WorkspaceRole) {
  return canManageMember(actor, next);
}

export function isLastOwner(members: readonly Pick<WorkspaceMember, "id" | "role">[], memberId: string) {
  const owners = members.filter((member) => isOwner(member.role));
  return owners.length === 1 && owners[0].id === memberId;
}

export interface WorkspaceRepository {
  findMembership(userId: string, slug: string): Promise<WorkspaceMembership | undefined>;
  ensurePersonalWorkspace(userId: string): Promise<void>;
  listMemberships(userId: string): Promise<WorkspaceMembership[]>;
  listMembers(workspaceId: string): Promise<WorkspaceMember[]>;
  createTeam(actor: Actor, name: string): Promise<{ slug: string }>;
  renameTeam(actor: Actor, workspaceId: string, name: string): Promise<void>;
  deleteTeam(actor: Actor, workspaceId: string): Promise<void>;
  changeRole(actor: Actor, workspaceId: string, memberId: string, role: WorkspaceRole): Promise<void>;
  removeMember(actor: Actor, workspaceId: string, memberId: string): Promise<void>;
  leave(actor: Actor, workspaceId: string): Promise<void>;
  // すでにメンバーなら何もしない。
  addMember(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void>;
  // 相手を owner に、自分を admin にする。どちらか片方だけが変わることはない。
  transferOwnership(workspaceId: string, fromMemberId: string, toMemberId: string): Promise<boolean>;
  // 同じワークスペースのメンバー変更、アイコンの保存、チームの削除を 1 件ずつ行う。
  exclusively<T>(workspaceId: string, work: () => Promise<T>): Promise<T>;
}
