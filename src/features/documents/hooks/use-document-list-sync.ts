import { useCallback, useEffect, useRef } from "react";
import type { DocumentEntry, DocumentFolder, DocumentListing, DocumentSummary } from "@/server/domain/documents/documents";
import { documentChangesChannel, documentChangesTabId, type DocumentRequest } from "../api/documents-api";
import { fetchDocumentContents } from "./use-document-contents";

export function mergeDocumentList(previous: DocumentListing[], entries: DocumentSummary[]): DocumentListing[] {
  const cached = new Map(previous.map((entry) => [entry.id, entry]));
  return entries.map((entry) => {
    const old = cached.get(entry.id);
    if (!old) return entry;
    if (old.revision > entry.revision) return { ...old, folderId: entry.folderId, position: entry.position };
    return old.body === undefined ? entry : { ...entry, body: old.body, bodyTitle: old.bodyTitle ?? old.title, bodyRevision: old.bodyRevision ?? old.revision };
  });
}

export function onDocumentListMessage(message: unknown, synchronize: () => void) {
  if (message !== documentChangesTabId) synchronize();
}

export function useDocumentListSync(request: DocumentRequest, apply: (folders?: DocumentFolder[], entries?: DocumentSummary[], loaded?: DocumentEntry) => void) {
  const pending = useRef<{ controller: AbortController; documentId?: string } | undefined>(undefined);
  const generation = useRef(0);
  const needsSync = useRef(false);
  const mounted = useRef(false);
  const refresh = useCallback(async function refresh(id?: string): Promise<DocumentEntry | undefined> {
    if (!id && pending.current?.documentId) {
      needsSync.current = true;
      return;
    }
    const started = ++generation.current;
    pending.current?.controller.abort();
    const controller = new AbortController();
    pending.current = { controller, documentId: id };
    try {
      const [list, [loaded]] = await Promise.all([
        request("", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) }),
        id ? fetchDocumentContents(request, [id], controller.signal) : [],
      ]);
      if (!controller.signal.aborted) {
        if (generation.current === started) {
          apply(list.data.folders, list.data.entries, loaded);
        } else {
          needsSync.current = true;
          apply(undefined, undefined, loaded);
        }
        return loaded;
      }
    } catch (error) {
      if (id || !controller.signal.aborted) throw error;
    } finally {
      if (pending.current?.controller === controller) {
        pending.current = undefined;
        if (needsSync.current) {
          needsSync.current = false;
          void refresh().catch(() => undefined);
        }
      }
    }
  }, [request, apply]);

  useEffect(() => {
    const invalidate = () => {
      generation.current++;
      if (!pending.current) return;
      needsSync.current = true;
      if (pending.current.documentId) return;
      pending.current.controller.abort();
    };
    const synchronize = () => { void refresh().catch(() => undefined); };
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(documentChangesChannel);
      channel.addEventListener("message", (event) => {
        onDocumentListMessage(event.data, synchronize);
      });
    } catch {
      // Window focus still refreshes the list when channels are unavailable.
    }
    window.addEventListener("focus", synchronize);
    // 画面を離れても state は残る（Activity）。戻ってきたときは、離れていた間の変更を取り込む。
    if (mounted.current) synchronize();
    mounted.current = true;
    window.addEventListener(documentChangesChannel, invalidate);
    return () => {
      needsSync.current = false;
      pending.current?.controller.abort();
      pending.current = undefined;
      try { channel?.close(); } catch { /* The channel may be unavailable. */ }
      window.removeEventListener("focus", synchronize);
      window.removeEventListener(documentChangesChannel, invalidate);
    };
  }, [refresh]);

  return refresh;
}
