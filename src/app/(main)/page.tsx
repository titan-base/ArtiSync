import Link from "next/link";
import { SignOutButton } from "@/features/auth/components/sign-out-button";
import { CreateTeamForm } from "@/features/workspaces/components/create-team-form";
import { WorkspaceIcon } from "@/features/workspaces/components/workspace-icon";
import { panel, secondaryButton } from "@/components/ui/styles";
import { workspaceService } from "@/server/bootstrap";
import { requirePageUser } from "./_lib/page-access";
import { TeamSettings } from "./_components/team-settings";

export const instant = false;

// オーバービューができるまでの暫定画面。各ワークスペースへの移動と、チーム機能の操作をここで行う。
export default async function Home({ searchParams }: { searchParams: Promise<{ team?: string | string[] }> }) {
  const user = await requirePageUser("/");
  const { team } = await searchParams;
  const workspaces = await workspaceService.list(user.id);
  const selected = workspaces.find(({ kind, slug }) => kind === "team" && slug === team);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-4">
          <h1 className="text-lg font-semibold">ArtiSync</h1>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="break-all">{user.name}（{user.email}）</span>
            <SignOutButton ownerId={user.id} />
          </div>
        </div>
      </header>
      <main className="mx-auto grid max-w-5xl gap-6 px-5 py-8">
        <section aria-labelledby="workspaces" className={panel}>
          <h2 id="workspaces" className="mb-3 font-semibold">ワークスペース</h2>
          <ul className="divide-y divide-slate-200">
            {workspaces.map((workspace) => (
              <li key={workspace.id} className="flex flex-wrap items-center gap-3 py-3">
                <WorkspaceIcon slug={workspace.slug} name={workspace.name} iconId={workspace.iconId} />
                <div className="min-w-40 grow">
                  <p className="break-all font-medium">{workspace.name}</p>
                  <p className="text-xs text-slate-600">
                    {workspace.kind === "personal" ? "自分だけの場所" : `チーム・${workspace.role}`}
                    {workspace.joinRequestCount > 0 && <strong className="ml-2 text-amber-800">参加の申請 {workspace.joinRequestCount}件</strong>}
                  </p>
                </div>
                <Link href={`/w/${workspace.slug}`} className={secondaryButton}>開く</Link>
                {workspace.kind === "team" && <Link href={workspace === selected ? "/" : `/?team=${workspace.slug}`} scroll={false}
                  aria-current={workspace === selected ? "true" : undefined}
                  className={`${secondaryButton} aria-[current=true]:border-violet-400 aria-[current=true]:bg-violet-50`}>
                  {workspace === selected ? "管理を閉じる" : "管理"}
                </Link>}
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="create-team" className={panel}>
          <h2 id="create-team" className="mb-3 font-semibold">チームを作る</h2>
          <CreateTeamForm />
        </section>
        {selected && <section aria-labelledby="manage-team">
          <h2 id="manage-team" className="mb-3 break-all text-lg font-semibold">「{selected.name}」の管理</h2>
          <TeamSettings userId={user.id} slug={selected.slug} />
        </section>}
      </main>
    </div>
  );
}
