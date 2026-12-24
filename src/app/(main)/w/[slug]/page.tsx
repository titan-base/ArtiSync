import Link from "next/link";
import { ProjectList } from "@/features/projects/components/project-list";
import { WorkspaceIcon } from "@/features/workspaces/components/workspace-icon";
import { isManager } from "@/features/workspaces/roles";
import { secondaryButton } from "@/components/ui/styles";
import { projectService, workspaceService } from "@/server/bootstrap";
import { orNotFound, requirePageUser } from "../../_lib/page-access";

export const instant = false;

// ワークスペースのトップ。プロジェクトの一覧を出す。
export default async function WorkspacePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requirePageUser(`/w/${slug}`);
  const workspace = await orNotFound(workspaceService.get(user.id, slug));
  const [projects, workspaces] = await Promise.all([projectService.list(user.id, slug), workspaceService.list(user.id)]);
  const joinRequestCount = workspaces.find((item) => item.id === workspace.id)?.joinRequestCount ?? 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <main className="mx-auto grid max-w-5xl gap-6 px-5 py-8">
        <header className="flex flex-wrap items-center gap-3">
          <WorkspaceIcon slug={slug} name={workspace.name} iconId={workspace.iconId} className="size-12" />
          <div className="min-w-40 grow">
            <h1 className="break-all text-xl font-semibold">{workspace.name}</h1>
            <p className="text-sm text-slate-600">{workspace.kind === "personal" ? "自分だけの場所" : `チーム・${workspace.role}`}</p>
          </div>
          {workspace.kind === "team" && <Link href={`/w/${slug}/settings`} className={secondaryButton}>
            メンバーと設定{joinRequestCount > 0 && <strong className="ml-2 text-amber-800">申請 {joinRequestCount}件</strong>}
          </Link>}
        </header>
        <nav aria-label="ワークスペースの切り替え" className="flex flex-wrap gap-2 text-sm">
          <Link href="/" className={secondaryButton}>ホーム</Link>
          {workspaces.map((item) => (
            <Link key={item.id} href={`/w/${item.slug}`} aria-current={item.id === workspace.id ? "page" : undefined}
              className={`${secondaryButton} break-all aria-[current=page]:border-violet-400 aria-[current=page]:bg-violet-50`}>{item.name}</Link>
          ))}
        </nav>
        <ProjectList slug={slug} projects={projects} canEdit={workspace.role !== "observer"} canDelete={isManager(workspace.role)} />
      </main>
    </div>
  );
}
