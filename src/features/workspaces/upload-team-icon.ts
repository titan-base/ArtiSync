import { requestApi, workspaceApiPath } from "@/lib/api";

export const iconAccept = "image/png,image/jpeg,image/webp";

export function uploadTeamIcon(slug: string, file: File) {
  if (file.size > 2 * 1024 * 1024) return Promise.reject(new Error("画像は2 MBまでです。"));
  return requestApi(workspaceApiPath(slug, "/icon"), {
    method: "PUT", body: file, headers: { "Content-Type": file.type || "image/png" },
  });
}
