import { NextResponse, type NextRequest } from "next/server";
import { getLoginUser, OperationError, workspaceService } from "@/server/bootstrap";

export const config = { matcher: "/w/:slug/:path*" };

// Cache Components では、ページの中で notFound() を呼ぶ前にステータス 200 が送られる。
// メンバーでない人に 404 を返すため、描画を始める前にここで確かめる。各ページでも権限を確かめている。
export async function proxy(request: NextRequest) {
  const user = await getLoginUser(request.headers);
  if (!user) return NextResponse.next();
  const slug = request.nextUrl.pathname.split("/")[2] ?? "";
  try {
    await workspaceService.get(user.id, slug);
    return NextResponse.next();
  } catch (error) {
    if (!(error instanceof OperationError) || error.kind !== "not-found") throw error;
    return NextResponse.rewrite(new URL("/not-found", request.url), { status: 404 });
  }
}
