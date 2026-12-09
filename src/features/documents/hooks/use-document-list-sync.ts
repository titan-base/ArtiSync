import { useCallback, useEffect, useRef } from "react";
import type { DocumentFolder, DocumentListing, DocumentSummary } from "@/server/domain/documents/documents";
import { documentChangesChannel, requestDocuments } from "../api/documents-api";

export function mergeDocumentList(previous: DocumentListing[], entries: DocumentSummary[]): DocumentListing[] {
  const cached = new Map(previous.map((entry) => [entry.id, entry]));
  return entries.map((entry) => {
    const old = cached.get(entry.id);
    if (!old) return entry;
    if (old.revision > entry.revision) return { ...old, folderId: entry.folderId, position: entry.position };
    return { ...entry, body: old.revision === entry.revision ? old.body : undefined };
  });
}

export function useDocumentListSync(apply: (folders: DocumentFolder[], entries: DocumentSummary[]) => void) {
  const pending = useRef<AbortController | undefined>(undefined);
  const refresh = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const { data } = await requestDocuments("/", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
      if (!controller.signal.aborted) apply(data.folders, data.entries);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (pending.current === controller) pending.current = undefined;
    }
  }, [apply]);

  useEffect(() => {
    const invalidate = () => pending.current?.abort();
    const synchronize = () => { void refresh().catch(() => undefined); };
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(documentChangesChannel) : undefined;
    channel?.addEventListener("message", synchronize);
    window.addEventListener("focus", synchronize);
    window.addEventListener(documentChangesChannel, invalidate);
    return () => {
      invalidate();
      channel?.close();
      window.removeEventListener("focus", synchronize);
      window.removeEventListener(documentChangesChannel, invalidate);
    };
  }, [refresh]);

  return refresh;
}
