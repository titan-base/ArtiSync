import Link from "next/link";
import { notFound } from "next/navigation";
import { workspaceService } from "@/server/bootstrap";
import { TeamSettings } from "../../../_components/team-settings";
import { orNotFound, requirePageUser } from "../../../_lib/page-access";

export const instant = false;

export default async function TeamSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requirePageUser(`/w/${slug}/settings`);
  const workspace = await orNotFound(workspaceService.get(user.id, slug));
  // 個人用ワークスペースには、メンバーや招待の管理がない。
  if (workspace.kind !== "team") notFound();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <main className="mx-auto grid max-w-5xl gap-4 px-5 py-8">
        <Link href={`/w/${slug}`} className="text-sm text-violet-700 hover:underline">← {workspace.name}</Link>
        <h1 className="text-xl font-semibold">メンバーと設定</h1>
        <TeamSettings userId={user.id} slug={slug} />
      </main>
    </div>
  );
}
