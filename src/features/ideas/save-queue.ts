import type { Item } from "@/lib/ideas";
import type { SaveIdeaInput } from "@/server/domain/ideas/ideas";

export type SaveState = "idle" | "waiting" | "sending" | "failed" | "conflict" | "forbidden" | "not-found";

// プロジェクト全体のスナップショットを直列送信する。
// 応答のない操作は同じIDで再送し、その間の変更は最新の一件にまとめる。
export function createSaveQueue(
  initialRevision: number,
  send: (request: SaveIdeaInput) => Promise<Response>,
  notify: (state: SaveState) => void,
) {
  let revision = initialRevision;
  let pending: SaveIdeaInput | undefined;
  let latest: Item[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let locked = false;
  let sending = false;

  async function flush() {
    if (locked) return;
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
        if (response.status === 409 || response.status === 403 || response.status === 404) {
          locked = true;
          clearTimeout(timer);
          timer = undefined;
          notify(response.status === 409 ? "conflict" : response.status === 403 ? "forbidden" : "not-found");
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
    if (locked) return;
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
      if (timer && !locked) void flush();
    },
  };
}
