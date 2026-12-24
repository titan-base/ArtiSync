import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-lg p-6">
      <h1 className="text-xl font-semibold">ページが見つかりません</h1>
      <p className="mt-2 text-sm">URL が間違っているか、見る権限がありません。</p>
      <Link href="/" className="mt-4 inline-block underline">ホームへ</Link>
    </main>
  );
}
