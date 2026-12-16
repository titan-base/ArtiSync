import { useEffect, useState } from "react";
import { createSaveQueue, type SaveState } from "../save-queue";

const messages = {
  idle: "保存済み",
  waiting: "保存待ち",
  sending: "保存中",
  failed: "未保存の変更があります",
  conflict: "別の画面で更新されました。未保存の内容を控えて再読み込みしてください",
};

export function useSave(id: string, initialRevision: number) {
  const [state, setState] = useState<SaveState>("idle");
  // Workspace はプロジェクトIDを key にしているため、送信先は切り替わらない。
  const [queue] = useState(() => createSaveQueue(initialRevision, input =>
    fetch("/api/ideas/" + id, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }), setState));

  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (queue.hasChanges()) e.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      queue.finish();
    };
  }, [queue]);

  return { status: messages[state], conflict: state === "conflict", enqueue: queue.enqueue, flush: queue.flush };
}
