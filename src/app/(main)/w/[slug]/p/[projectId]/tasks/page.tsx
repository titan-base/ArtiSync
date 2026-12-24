import { ProjectScreen } from "@/features/projects/components/project-screen";
import { getPageProject, requirePageUser } from "../../../../../_lib/page-access";

export const instant = false;

export default async function ProjectTasksPage({ params }: { params: Promise<{ slug: string; projectId: string }> }) {
  const { slug, projectId } = await params;
  const user = await requirePageUser(`/w/${slug}/p/${projectId}/tasks`);
  const { workspace, project } = await getPageProject(user.id, slug, projectId);

  return (
    <ProjectScreen workspace={workspace} project={project} current="tasks">
      <p className="text-sm text-slate-600">タスク機能は準備中です。</p>
    </ProjectScreen>
  );
}
