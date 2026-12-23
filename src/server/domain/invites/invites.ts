import type { Workspace } from "../workspaces/workspaces";

// 招待リンクの期限。null は期限なし。
export const inviteDurationDays = { "1d": 1, "7d": 7, "30d": 30, never: null } as const;
export type InviteDuration = keyof typeof inviteDurationDays;
export const inviteDurations = Object.keys(inviteDurationDays) as InviteDuration[];

export type InviteLink = {
  id: string;
  email: string | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};
export type JoinRequest = { id: string; userId: string; name: string; email: string; emailVerified: boolean; createdAt: Date };
export type InviteUser = { id: string; email: string; emailVerified: boolean };

export function inviteExpiry(duration: InviteDuration, now: Date) {
  const days = inviteDurationDays[duration];
  return days === null ? null : new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

export function isInviteActive(link: Pick<InviteLink, "expiresAt" | "revokedAt">, now: Date) {
  return !link.revokedAt && (!link.expiresAt || link.expiresAt > now);
}

// 宛先を指定したリンクは、メールの確認が済んだ本人だけが使える。
export function canUseInvite(link: Pick<InviteLink, "email">, user: InviteUser) {
  return link.email === null || (user.emailVerified && user.email.toLowerCase() === link.email.toLowerCase());
}

export interface InviteTokenCipher {
  encrypt(token: string): Promise<string>;
  // 鍵が変わって復号できないときは undefined を返す。
  decrypt(encrypted: string): Promise<string | undefined>;
}

export interface InviteRepository {
  create(workspaceId: string, link: {
    tokenHash: string; tokenEncrypted: string; email: string | null; expiresAt: Date | null;
  }): Promise<InviteLink>;
  // 取り消していないリンクを返す。
  list(workspaceId: string): Promise<InviteLink[]>;
  findByTokenHash(tokenHash: string): Promise<{ link: InviteLink; workspace: Workspace } | undefined>;
  findEncryptedToken(workspaceId: string, id: string): Promise<string | undefined>;
  revoke(workspaceId: string, id: string): Promise<boolean>;
  // その宛先のリンクをすべて取り消す。email は小文字で渡す。
  revokeAddressed(workspaceId: string, email: string): Promise<void>;
  listRequests(workspaceId: string): Promise<JoinRequest[]>;
  findRequest(workspaceId: string, id: string): Promise<{ userId: string; email: string } | undefined>;
  hasRequest(workspaceId: string, userId: string): Promise<boolean>;
  createRequest(workspaceId: string, userId: string): Promise<void>;
  deleteRequest(workspaceId: string, userId: string): Promise<boolean>;
  countRequests(workspaceIds: string[]): Promise<Map<string, number>>;
}
