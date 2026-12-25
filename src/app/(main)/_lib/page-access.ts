import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { withNextPath } from "@/lib/next-path";
import { getLoginUser, OperationError, projectService, workspaceService } from "@/server/bootstrap";

// ログインしていなければログイン画面へ移し、ログイン後に path へ戻す。
export async function requirePageUser(path: string) {
  return await getLoginUser(await headers()) ?? redirect(withNextPath("/login", path));
}

// 見つからないものや、見る権限のないものは 404 の画面にする。
export async function orNotFound<T>(result: Promise<T>): Promise<T> {
  return orMissing(result, notFound);
}

// 見つからないときに、404 の画面にする前にほかの場所を探せるよう、代わりの値を返す。
export async function orMissing<T, U>(result: Promise<T>, missing: () => U): Promise<T | U> {
  try {
    return await result;
  } catch (error) {
    if (error instanceof OperationError && error.kind === "not-found") return missing();
    throw error;
  }
}

// プロジェクトの画面に出すワークスペースとプロジェクト。
export async function getPageProject(userId: string, slug: string, projectId: string) {
  const [workspace, projects] = await orNotFound(Promise.all([
    workspaceService.get(userId, slug), projectService.list(userId, slug),
  ]));
  const project = projects.find(({ id }) => id === projectId) ?? notFound();
  return { workspace: { slug, name: workspace.name }, project: { id: project.id, name: project.name } };
}
