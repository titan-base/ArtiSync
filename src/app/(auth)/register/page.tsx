import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { enabledProviders, getLoginState } from "@/server/bootstrap";
import { safeNextPath, withNextPath } from "@/lib/next-path";
import { AuthForm } from "@/features/auth/components/auth-form";

export const instant = false;

// 新規アカウントは OAuth で作成し、初回認証後はパスキー登録へ進む。
export default async function RegisterPage({ searchParams }: {
  searchParams: Promise<{ error?: string | string[]; next?: string | string[] }>;
}) {
  const query = await searchParams;
  const next = safeNextPath(query.next);
  const loginState = await getLoginState(await headers());
  if (loginState === "ready") redirect(next);
  if (loginState === "passkey-required") redirect(withNextPath("/login", next));

  return (
    <main className="card" aria-labelledby="register-title">
      <h1 id="register-title">新規登録</h1>
      <AuthForm mode="register" providers={enabledProviders} oauthFailed={Boolean(query.error)} next={next} />
      <p className="hint">アカウントをお持ちの方は <Link href={withNextPath("/login", next)}>ログイン</Link></p>
    </main>
  );
}
