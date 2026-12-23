import { redirect } from "next/navigation";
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
  const pathIn = (id: string) => `/w/${slug}/p/${id}/documents`
    + (typeof document === "string" ? `?document=${encodeURIComponent(document)}` : "");
  const user = await requirePageUser(pathIn(projectId));
  const target = { userId: user.id, slug, projectId };
  const { folders, entries } = await orNotFound(documentService.list(target));
  if (typeof document === "string" && !entries.some(({ id }) => id === document)) {
    const moved = await orNotFound(documentService.findMovedProject(target, document));
    if (moved) redirect(pathIn(moved.id));
  }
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
