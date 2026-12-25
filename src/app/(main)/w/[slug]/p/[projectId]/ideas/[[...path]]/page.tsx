import { notFound } from "next/navigation";
import { z } from "zod";
import { IdeasScreen } from "@/features/ideas/components/ideas-screen";
import { ProjectTabs } from "@/features/projects/components/project-tabs";
import { ideaService, projectService, workspaceService } from "@/server/bootstrap";
import { orNotFound, requirePageUser } from "../../../../../../_lib/page-access";

export const instant = false;

type Props = { params: Promise<{ slug: string; projectId: string; path?: string[] }> };

export default async function IdeasPage({ params }: Props) {
  const { slug, projectId, path } = await params;
  const suffix = path?.length ? "/" + path.join("/") : "";
  const user = await requirePageUser(`/w/${slug}/p/${projectId}/ideas${suffix}`);

  if (path && (path.length !== 2 || path[0] !== "boards" || !z.uuid().safeParse(path[1]).success)) {
    notFound();
  }

  const target = { userId: user.id, slug, projectId };
  const [workspace, projects, members, ideas, initialBoard] = await orNotFound(Promise.all([
    workspaceService.get(user.id, slug),
    projectService.list(user.id, slug),
    workspaceService.listMembers(user.id, slug),
    ideaService.tree(target),
    path?.[1] ? ideaService.board(target, path[1]) : undefined,
  ]));

  const project = projects.find(({ id }) => id === projectId) ?? notFound();
  if (path && !ideas.files.some((f) => !f.deleted && f.kind === "board" && f.id === path[1])) {
    notFound();
  }

  const files = ideas.files.map(file => initialBoard?.id === file.id ? initialBoard : file);
  return (
    <IdeasScreen
      key={`${user.id}/${projectId}`}
      workspace={{ slug, name: workspace.name, kind: workspace.kind }}
      project={{ id: project.id, name: project.name, files, authorColors: { ...ideas.authorColors, ...initialBoard?.authorColors } }}
      currentUser={{ id: user.id, name: user.name }}
      members={members.map(({ userId, name }) => ({ id: userId, name }))}
      canEdit={workspace.role !== "observer"}
      initial={path?.[1]}
      projectTabs={<ProjectTabs slug={slug} projectId={projectId} current="ideas" />}
    />
  );
}
