import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { withNextPath } from "@/lib/next-path";
import { getLoginUser, OperationError } from "@/server/bootstrap";

// ログインしていなければログイン画面へ移し、ログイン後に path へ戻す。
export async function requirePageUser(path: string) {
  return await getLoginUser(await headers()) ?? redirect(withNextPath("/login", path));
}

// 見つからないものや、見る権限のないものは 404 の画面にする。
export async function orNotFound<T>(result: Promise<T>): Promise<T> {
  try {
    return await result;
  } catch (error) {
    if (error instanceof OperationError && error.kind === "not-found") notFound();
    throw error;
  }
}
