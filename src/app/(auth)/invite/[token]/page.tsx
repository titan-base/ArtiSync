import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/features/auth/components/sign-out-button";
import { AcceptInvite } from "@/features/invites/components/accept-invite";
import { withNextPath } from "@/lib/next-path";
import { getLoginUser, inviteService } from "@/server/bootstrap";

export const instant = false;
// 外部のサイトへ移ったときに、URL に入っているトークンを渡さない。
export const metadata: Metadata = { title: "チームへの招待 | ArtiSync", referrer: "same-origin", robots: { index: false } };

// 招待リンクの受け取り画面。ログインの前後どちらでも開ける。
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const path = `/invite/${encodeURIComponent(token)}`;
  const user = await getLoginUser(await headers());
  const invite = await inviteService.preview(token, user ?? undefined);

  if (invite.status === "member") redirect(`/w/${invite.slug}`);
  if (invite.status === "invalid") {
    return (
      <main className="card" aria-labelledby="invite-title">
        <h1 id="invite-title">招待リンクを使えません</h1>
        <p className="hint">期限が切れたか、取り消されています。招待してくれた人に新しいリンクを頼んでください。</p>
        <p className="hint"><Link href="/">ホームへ</Link></p>
      </main>
    );
  }

  const joining = invite.requiresApproval
    ? "参加には管理者の承認が要ります。ロールは承認する人が決めます。"
    : "参加すると、member（編集できるメンバー）になります。";
  return (
    <main className="card" aria-labelledby="invite-title">
      <h1 id="invite-title">「{invite.workspaceName}」への招待</h1>
      {invite.status === "signed-out" && <>
        <p className="hint">{joining}</p>
        <p className="hint"><Link href={withNextPath("/login", path)}>ログインして参加</Link></p>
        <p className="hint"><Link href={withNextPath("/register", path)}>新規登録して参加</Link></p>
      </>}
      {invite.status === "ready" && <>
        <p className="hint">{user?.email} で参加します。{joining}</p>
        <AcceptInvite token={token} requiresApproval={invite.requiresApproval} />
      </>}
      {invite.status === "pending" && <>
        <p className="hint" role="status">承認待ちです。管理者が承認すると、チームに入れます。</p>
        <p className="hint"><Link href="/">ホームへ</Link></p>
      </>}
      {invite.status === "wrong-account" && user && <>
        <p className="hint">このアカウント（{user.email}）では参加できません。{!user.emailVerified && "メールアドレスの確認が済んでいないアカウントは使えません。"}招待された宛先のアカウントで入り直してください。</p>
        <SignOutButton ownerId={user.id} label="別のアカウントでログイン" redirectTo={withNextPath("/login", path)} />
      </>}
    </main>
  );
}
