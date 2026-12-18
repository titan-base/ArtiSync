import Link from "next/link";

export default function MissingBoard() {
  return <main className="p-8">
    <h1 className="mb-4 text-xl font-bold">プロジェクトまたはボードが見つかりません</h1>
    <Link href="/projects" className="underline">個人プロジェクト一覧に戻る</Link>
  </main>;
}
