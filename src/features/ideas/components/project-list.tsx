"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ideasPath } from "../paths";
import { projectName } from "@/lib/ideas";
import Link from "next/link";

export function ProjectList({ projects }: { projects: { id: string; name: string }[] }) {
  const [error, setError] = useState("");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return <main className="mx-auto w-full max-w-3xl p-8">
    <Link href="/">← ホーム</Link>
    <h1 className="my-8 text-2xl font-bold">個人プロジェクト</h1>
    <form className="mb-8 flex flex-wrap gap-3" onSubmit={async e => {
      e.preventDefault();
      const name = String(new FormData(e.currentTarget).get("name")).trim();
      if (busy) return;
      const result = projectName.safeParse(name);
      if (!result.success) {
        setError(result.error.issues[0].message);
        e.currentTarget.querySelector("input")?.focus();
        return;
      }
      setError("");
      setBusy(true);
      try {
        const response = await fetch("/api/ideas", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
        });
        if (!response.ok) throw Error();
        router.push(ideasPath((await response.json()).id));
      } catch {
        setError("プロジェクトを作成できませんでした");
        setBusy(false);
      }
    }}>
      <input className="flex-1 rounded-lg border p-3" aria-label="プロジェクト名" name="name" placeholder="プロジェクト名" />
      <button disabled={busy} className="rounded-lg bg-indigo-600 px-5 py-3 text-white">＋ プロジェクトを作成</button>
      {error && <p role="alert" className="w-full text-red-600">{error}</p>}
    </form>
    {!projects.length && <section className="rounded-xl border border-dashed border-slate-300 p-8 text-center">
      <h2 className="mb-2 font-semibold">まだプロジェクトがありません</h2>
      <p>上の欄に名前を入力し、最初のプロジェクトを作成しましょう。</p>
    </section>}
    {projects.map(p => <Link key={p.id} className="mb-3 flex justify-between rounded-xl border border-zinc-300 p-5 hover:border-indigo-500" href={ideasPath(p.id)}>
      <strong className="break-all">{p.name}</strong><span className="shrink-0">アイデア →</span>
    </Link>)}
  </main>;
}
