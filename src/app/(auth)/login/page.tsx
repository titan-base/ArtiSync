import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { enabledProviders, getLoginState } from "@/server/bootstrap";
import { AuthForm } from "@/features/auth/components/auth-form";
import { safeNextPath, withNextPath } from "@/lib/next-path";
import { PasskeyRegistration } from "@/features/auth/components/passkey-registration";

// セッションとパスキーの登録状況を確認してから画面を表示する。
export const instant = false;

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ error?: string | string[]; next?: string | string[] }>;
}) {
  const query = await searchParams;
  const next = safeNextPath(query.next);
  const loginState = await getLoginState(await headers());
  if (loginState === "ready") redirect(next);

  if (loginState === "passkey-required") {
    return (
      <main className="card" aria-labelledby="passkey-title">
        <h1 id="passkey-title">パスキーを登録</h1>
        <p className="hint">パスキーを登録すると、次回からパスキーでログインできます。</p>
        <PasskeyRegistration next={next} />
      </main>
    );
  }

  return (
    <main className="card" aria-labelledby="login-title">
      <h1 id="login-title">ログイン</h1>
      <AuthForm mode="login" providers={enabledProviders} oauthFailed={Boolean(query.error)} next={next} />
      <p className="hint">初めての方は <Link href={withNextPath("/register", next)}>新規登録</Link></p>
    </main>
  );
}
