export const documentChangesChannel = "artisync:document-changes";
export const documentSessionExpired = "artisync:document-session-expired";

export class DocumentRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function requestDocuments(path: string, options?: RequestInit) {
  const response = await fetch(`/api/documents${path}`, {
    ...options,
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });

  if (!response.ok && response.status !== 409) {
    if (response.status === 401) window.dispatchEvent(new Event(documentSessionExpired));
    const message = response.status === 401
      ? "セッションが切れました。ログインし直してください。"
      : "操作を完了できませんでした。もう一度お試しください。";
    throw new DocumentRequestError(response.status, message);
  }

  const data = await response.json();
  if (response.ok && options?.method && options.method !== "GET" && path !== "/contents") {
    window.dispatchEvent(new Event(documentChangesChannel));
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(documentChangesChannel);
      channel.postMessage(null);
      channel.close();
    }
  }
  return { status: response.status, data };
}
