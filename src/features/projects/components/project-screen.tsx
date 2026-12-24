import type { ReactNode } from "react";
import Link from "next/link";
import { ProjectTabs, type ProjectTab } from "./project-tabs";

// プロジェクトの画面の共通の枠。文書画面は独自のヘッダーを持つので、タブだけを使う。
export function ProjectScreen({ workspace, project, current, children }: {
  workspace: { slug: string; name: string };
  project: { id: string; name: string };
  current: ProjectTab;
  children?: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            <Link href={`/w/${workspace.slug}`} className="break-all text-violet-700">{workspace.name}</Link>
          </p>
          <h1 className="mt-1 break-all text-sm text-slate-700">{project.name}</h1>
        </div>
        <ProjectTabs slug={workspace.slug} projectId={project.id} current={current} />
      </header>
      <main className="mx-auto max-w-5xl px-5 py-8">{children}</main>
    </div>
  );
}
