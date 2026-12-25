import { ProjectScreen } from "@/features/projects/components/project-screen";
import { getPageProject, requirePageUser } from "../../../../_lib/page-access";

export const instant = false;

// プロジェクトのトップ。AI チャットやタスクなどは、ここに置いていく。
export default async function ProjectOverviewPage({ params }: { params: Promise<{ slug: string; projectId: string }> }) {
  const { slug, projectId } = await params;
  const user = await requirePageUser(`/w/${slug}/p/${projectId}`);
  const { workspace, project } = await getPageProject(user.id, slug, projectId);

  return <ProjectScreen workspace={workspace} project={project} current="overview" />;
}
