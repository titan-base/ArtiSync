import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import type { InviteTokenCipher } from "../../domain/invites/invites";

// ログインの鍵を変えても再コピーできるよう、BETTER_AUTH_SECRET とは別の鍵を使う。
function inviteTokenKey() {
  const key = process.env.INVITE_TOKEN_KEY;
  if (!key) throw new Error("INVITE_TOKEN_KEY is required to create invite links");
  return key;
}

export const inviteTokenCipher: InviteTokenCipher = {
  encrypt: async (data) => symmetricEncrypt({ key: inviteTokenKey(), data }),
  async decrypt(data) {
    const key = inviteTokenKey();
    try {
      return await symmetricDecrypt({ key, data });
    } catch {
      return undefined;
    }
  },
};
