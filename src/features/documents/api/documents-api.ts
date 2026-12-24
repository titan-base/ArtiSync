import type { DocumentProject } from "@/server/domain/documents/documents";

export const documentChangesChannel = "artisync:document-changes";
export const documentChangesTabId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const documentSessionExpired = "artisync:document-session-expired";
// 操作が権限不足で断られたことを知らせるイベント。
export const documentForbidden = "artisync:document-forbidden";

export class DocumentRequestError extends Error {
  readonly status: number;
  // 保存しようとした文書が別のプロジェクトへ移されていたときの移動先。
  readonly movedTo?: DocumentProject;

  constructor(status: number, message: string, movedTo?: DocumentProject) {
    super(message);
    this.status = status;
    this.movedTo = movedTo;
  }
}

// プロジェクトごとの文書 API を呼ぶ関数。プロジェクトを開いている間は同じものを使い回す。
export type DocumentRequest = ReturnType<typeof createDocumentRequest>;

export function documentsApiPath(slug: string, projectId: string) {
  return `/api/workspaces/${encodeURIComponent(slug)}/projects/${encodeURIComponent(projectId)}/documents`;
}

export function createDocumentRequest(apiPath: string) {
  return (path: string, options?: RequestInit) => requestDocuments(apiPath, path, options);
}

async function requestDocuments(apiPath: string, path: string, options?: RequestInit) {
  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(apiPath + path, {
    ...options,
    headers,
    cache: "no-store",
  });

  if (!response.ok && response.status !== 409) {
    if (response.status === 401) {
      window.dispatchEvent(new Event(documentSessionExpired));
      throw new DocumentRequestError(401, "セッションが切れました。ログインし直してください。");
    }
    if (response.status === 403) window.dispatchEvent(new Event(documentForbidden));
    const payload = await response.json().catch(() => undefined);
    const message = typeof payload?.error === "string"
      ? payload.error : "操作を完了できませんでした。もう一度お試しください。";
    throw new DocumentRequestError(response.status, message, payload?.movedTo);
  }

  const data = await response.json();
  if (response.ok && options?.method && options.method !== "GET" && path !== "/contents") {
    window.dispatchEvent(new Event(documentChangesChannel));
    try {
      const channel = new BroadcastChannel(documentChangesChannel);
      try {
        channel.postMessage(documentChangesTabId);
      } finally {
        channel.close();
      }
    } catch {
      // Cross-tab notifications are optional when the browser restricts channels.
    }
  }
  return { status: response.status, data };
}
