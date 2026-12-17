import type { Item } from "@/lib/ideas";
import type { Save } from "@/server/domain/ideas/projects";

export type SaveState = "idle" | "waiting" | "sending" | "failed" | "conflict";

// プロジェクト全体のスナップショットを直列送信する。
// 応答のない操作は同じIDで再送し、その間の変更は最新の一件にまとめる。
export function createSaveQueue(
  initialRevision: number,
  send: (request: Save) => Promise<Response>,
  notify: (state: SaveState) => void,
) {
  let revision = initialRevision;
  let pending: Save | undefined;
  let latest: Item[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let conflict = false;
  let sending = false;

  async function flush() {
    if (conflict) return;
    clearTimeout(timer);
    timer = undefined;
    if (sending || (!pending && !latest)) return;
    sending = true;
    notify("sending");
    try {
      while (pending || (latest && !timer)) {
        if (!pending && latest) {
          pending = { files: latest, operation: crypto.randomUUID(), revision };
          latest = undefined;
        }
        if (!pending) break;
        const response = await send(pending);
        if (response.status === 409) {
          conflict = true;
          clearTimeout(timer);
          notify("conflict");
          return;
        }
        if (!response.ok) throw new Error("保存失敗");
        revision++;
        pending = undefined;
      }
      notify(latest ? "waiting" : "idle");
    } catch {
      notify("failed");
    } finally {
      sending = false;
    }
  }

  function enqueue(files: Item[], debounce = false) {
    if (conflict) return;
    latest = files;
    clearTimeout(timer);
    if (!debounce) return void flush();
    if (!sending) notify("waiting");
    timer = setTimeout(flush, 350);
  }

  return {
    enqueue, flush,
    hasChanges: () => !!pending || !!latest,
    finish() {
      if (timer && !conflict) void flush();
    },
  };
}
