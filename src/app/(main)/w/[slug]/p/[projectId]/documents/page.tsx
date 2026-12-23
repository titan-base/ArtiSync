import { DocumentsScreen } from "@/features/documents/components/documents-screen";
import { ProjectTabs } from "@/features/projects/components/project-tabs";
import { documentService, projectService, workspaceService } from "@/server/bootstrap";
import { orNotFound, requirePageUser } from "../../../../../_lib/page-access";

export const instant = false;

export default async function DocumentsPage({ params, searchParams }: {
  params: Promise<{ slug: string; projectId: string }>;
  searchParams: Promise<{ document?: string | string[] }>;
}) {
  const { slug, projectId } = await params;
  const { document } = await searchParams;
  const path = `/w/${slug}/p/${projectId}/documents`;
  const user = await requirePageUser(typeof document === "string" ? `${path}?document=${encodeURIComponent(document)}` : path);
  const { folders, entries } = await orNotFound(documentService.list({ userId: user.id, slug, projectId }));
  const [workspace, projects] = await orNotFound(Promise.all([
    workspaceService.get(user.id, slug), projectService.list(user.id, slug),
  ]));
  const items = projects.map(({ id, name }) => ({ id, name }));
  const project = items.find(({ id }) => id === projectId) ?? { id: projectId, name: "プロジェクト" };

  return (
    <DocumentsScreen key={`${user.id}/${projectId}`} ownerId={user.id} workspace={{ slug, name: workspace.name }}
      project={project} projects={items} readOnly={workspace.role === "observer"}
      initialFolders={folders} initialEntries={entries}
      projectTabs={<ProjectTabs slug={slug} projectId={projectId} current="documents" />} />
  );
}
