import { Suspense } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ideaService, getIdeaUser } from "@/server/bootstrap";
import { Workspace } from "@/features/ideas/components/workspace";
import { personalSlug } from "@/features/ideas/paths";

type Props = { params: Promise<{ slug: string; projectId: string; path?: string[] }> };
export default function Page(props: Props) {
  return <Suspense fallback={
    <main role="status" className="grid flex-1 place-items-center bg-slate-50 text-slate-600">
      <div className="flex items-center gap-3">
        <span className="size-5 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
        ボードを読み込んでいます
      </div>
    </main>
  }><Project {...props} /></Suspense>;
}

async function Project({ params }: Props) {
  const user = await getIdeaUser(await headers());
  if (!user) redirect("/login");
  const { slug, projectId, path } = await params;
  if (slug !== personalSlug) {
    return <main className="p-8">このワークスペースにはアクセスできません。 <a href="/projects">一覧に戻る</a></main>;
  }
  if (!z.uuid().safeParse(projectId).success ||
    (path && (path.length !== 2 || path[0] !== "boards" || !z.uuid().safeParse(path[1]).success))) notFound();

  const project = await ideaService.find(user.id, projectId);
  if (!project || (path && !project.files.some(f =>
    !f.deleted && f.kind === "board" && f.id === path[1]))) notFound();

  return <Workspace key={projectId} workspaceSlug={slug} project={project} author={user.name} initial={path?.[1]} />;
}
