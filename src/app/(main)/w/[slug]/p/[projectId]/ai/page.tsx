import { ProjectScreen } from "@/features/projects/components/project-screen";
import { AgentPanel } from "@/features/ai-agents/components/agent-panel";
import { getPageProject, requirePageUser } from "../../../../../_lib/page-access";

export const instant = false;

export default async function ProjectAiPage({ params }: { params: Promise<{ slug: string; projectId: string }> }) {
  const { slug, projectId } = await params;
  const user = await requirePageUser(`/w/${slug}/p/${projectId}/ai`);
  const { workspace, project } = await getPageProject(user.id, slug, projectId);

  return (
    <ProjectScreen workspace={workspace} project={project} current="ai">
      <AgentPanel key={projectId} base={`/api/workspaces/${slug}/projects/${projectId}/ai`} />
    </ProjectScreen>
  );
}
