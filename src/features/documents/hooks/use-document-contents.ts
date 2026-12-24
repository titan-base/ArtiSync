import { useEffect, useEffectEvent, useState } from "react";
import type { DocumentEntry, DocumentListing } from "@/server/domain/documents/documents";
import type { DocumentRequest } from "../api/documents-api";

export function loadedDocument(item: DocumentListing): DocumentEntry | undefined {
  if (item.body === undefined) return;
  return {
    id: item.id, folderId: item.folderId, position: item.position,
    body: item.body, title: item.bodyTitle ?? item.title, revision: item.bodyRevision ?? item.revision,
  };
}

export function needsDocumentBody(item: DocumentListing) {
  return item.body === undefined || (item.bodyRevision ?? item.revision) !== item.revision;
}

export async function fetchDocumentContents(request: DocumentRequest, ids: string[], signal?: AbortSignal): Promise<DocumentEntry[]> {
  const timeout = AbortSignal.timeout(20_000);
  const { data } = await request("/contents", {
    method: "POST", body: JSON.stringify({ ids }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  return data;
}

export function useDocumentContents(request: DocumentRequest, key: string, entries: DocumentListing[], apply: (loaded: DocumentEntry[]) => void) {
  const [error, setError] = useState<{ key: string; message: string }>();
  const [attempt, setAttempt] = useState(0);
  const ids = new Set(key.split(","));
  const revisionKey = entries.filter((entry) => ids.has(entry.id)).map(({ id, revision }) => `${id}:${revision}`).sort().join(",");
  const applyBatch = useEffectEvent(apply);
  const missing = useEffectEvent((ids: string[]) => {
    const loaded = new Set(entries.filter((item) => !needsDocumentBody(item)).map((item) => item.id));
    return ids.filter((id) => !loaded.has(id));
  });

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    async function load() {
      const ids = missing(key.split(","));
      let incomplete = false;
      try {
        for (let offset = 0; offset < ids.length; offset += 10) {
          const batch = ids.slice(offset, offset + 10);
          const loaded = await fetchDocumentContents(request, batch, controller.signal);
          if (controller.signal.aborted) return;
          applyBatch(loaded);
          incomplete ||= loaded.length !== batch.length;
        }
        if (incomplete) setError({ key, message: "一部の文書を取得できませんでした。" });
        else setError((previous) => previous?.key === key ? undefined : previous);
      } catch (failure) {
        if (!controller.signal.aborted) setError({ key, message: failure instanceof Error ? failure.message : "文書の取得に失敗しました。" });
      }
    }
    void load();
    return () => controller.abort();
  }, [request, key, attempt, revisionKey]);

  return {
    error: error?.key === key ? error.message : undefined,
    retry: () => {
      setError(undefined);
      setAttempt((previous) => previous + 1);
    },
  };
}
