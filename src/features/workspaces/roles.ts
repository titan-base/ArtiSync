import type { WorkspaceRole } from "@/server/domain/workspaces/workspaces";

export const roles: WorkspaceRole[] = ["owner", "admin", "member", "observer"];
export const roleLabels: Record<WorkspaceRole, string> = {
  owner: "owner（すべて）",
  admin: "admin（チームの管理）",
  member: "member（編集）",
  observer: "observer（見るだけ）",
};

// 画面に操作を出すかどうかの判定。権限そのものはサーバーの application 層が確かめる。
export const isManager = (role: WorkspaceRole) => role === "owner" || role === "admin";
export const assignableRoles = (role: WorkspaceRole) => role === "owner" ? roles : roles.filter((item) => item !== "owner");
