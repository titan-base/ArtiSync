// 失敗したときは、サーバーが返した理由をメッセージにして投げる。
export async function requestApi<T = unknown>(path: string, { json, ...options }: RequestInit & { json?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    cache: "no-store",
    ...options,
    ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { "Content-Type": "application/json" } }),
  });
  const payload = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new Error(typeof payload?.error === "string" ? payload.error : "操作を完了できませんでした。もう一度お試しください。");
  }
  return payload;
}

export function workspaceApiPath(slug: string, path = "") {
  return `/workspaces/${encodeURIComponent(slug)}${path}`;
}
