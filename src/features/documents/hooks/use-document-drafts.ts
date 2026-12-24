import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { DocumentContent, DocumentEntry, DocumentListing, DocumentProject } from "@/server/domain/documents/documents";
import { authClient } from "@/lib/auth-client";
import { clearDocumentDraftMemory, documentDraftKeys, documentDraftSignOutKey, documentDraftStoragePrefix, readDocumentDraft,
  purgeDocumentDrafts, removeDocumentDraft, stopWarningAboutMemoryDrafts, writeDocumentDraft } from "@/lib/document-draft-storage";
import { DocumentRequestError, documentSessionExpired, type DocumentRequest } from "../api/documents-api";
import { loadedDocument } from "./use-document-contents";

export function matchesLoadedDocument(current: DocumentContent, baseline?: DocumentListing) {
  const loaded = baseline && loadedDocument(baseline);
  return current.title.trim() === loaded?.title && current.body === loaded?.body;
}

export function tryPurgeDocumentDrafts(ownerId: string, id: string) {
  try {
    purgeDocumentDrafts(ownerId, id);
    return true;
  } catch {
    return false;
  }
}

type Draft = DocumentContent & { revision: number };
type SaveAttempt = DocumentContent & { baseRevision: number; requestId: string };
// path は、下書きを書いた文書画面のパス。
export type RecoveryRecord = { key: string; value: string; changedAt: number; draft: Draft; attempt?: SaveAttempt; path?: string };
// 文書を保存する先。path は下書きと一緒に覚えておく、文書画面のパス。
export type DocumentLocation = { request: DocumentRequest; path: string };
// record は、移動先に保存できず復旧用に残した下書き。
export type DocumentMove = { title: string; project: DocumentProject; record?: RecoveryRecord };
const maxBytes = 512 * 1024;
// 保存している間に続けて移されても、移動先を追うのはこの回数まで。
const maxRelocations = 3;

// 保存してある下書きを読む。壊れていて復旧できないものは undefined を返す。
function readRecoveryRecord(key: string): RecoveryRecord | undefined {
  const value = readDocumentDraft(key);
  if (!value) return;
  try {
    const { draft, changedAt, attempt, path } = JSON.parse(value);
    if (typeof draft?.title !== "string" || typeof draft?.body !== "string" ||
        !Number.isSafeInteger(draft.revision) || draft.revision <= 0 || !Number.isFinite(changedAt)) return;
    const savedAttempt = typeof attempt?.requestId === "string" && attempt.baseRevision === draft.revision &&
      typeof attempt.title === "string" && typeof attempt.body === "string" ? attempt as SaveAttempt : undefined;
    return { key, value, changedAt, draft, attempt: savedAttempt, path: typeof path === "string" ? path : undefined };
  } catch {
    return;
  }
}

// 下書きがほかの画面で復旧・破棄されずに残っているか。確かめられないときは残っているとみなす。
function isStoredRecord({ key, value }: RecoveryRecord) {
  try {
    return readDocumentDraft(key) === value;
  } catch {
    return true;
  }
}

// 下書きがほかの画面で片付けられ、もう残っていないか。確かめられないときは残っているとみなす。
function isRemovedRecord({ key }: RecoveryRecord) {
  try {
    return readDocumentDraft(key) === null;
  } catch {
    return false;
  }
}

// 復旧待ちや別のタブの下書きも含めて、復旧できる下書きがこのブラウザーに残っているかを調べる。
export function hasStoredDocumentDraft(ownerId: string, ids: readonly string[]) {
  const prefix = documentDraftStoragePrefix(ownerId);
  return documentDraftKeys(ownerId, true).some((key) =>
    ids.includes(key.slice(prefix.length).split("/")[0]) && readRecoveryRecord(key) !== undefined);
}

export function restoreDocumentDraft(record: RecoveryRecord, savedRevision: number | undefined) {
  const draft = savedRevision !== undefined && savedRevision > record.draft.revision
    ? { ...record.draft, revision: savedRevision } : record.draft;
  const attempt = record.attempt?.baseRevision === savedRevision ? record.attempt : undefined;
  return { draft, attempt };
}

// isDiscarded は、応答を待つ間に下書きが破棄されたかを返す。破棄されていたら送り直さない。
async function sendSave(request: DocumentRequest, id: string, attempt: SaveAttempt, isDiscarded: () => boolean) {
  const send = () => request(`/${id}`, {
    method: "PUT", body: JSON.stringify(attempt), signal: AbortSignal.timeout(15_000),
  });
  try {
    return await send();
  } catch (failure) {
    const interrupted = failure instanceof TypeError || failure instanceof DOMException && failure.name === "TimeoutError";
    if (!interrupted || !navigator.onLine || isDiscarded()) throw failure;
    return send();
  }
}

// lockedIds は削除や移動の途中の文書。終わるまで編集も保存も受け付けない。
// locate は、文書が別のプロジェクトへ移されていたときに、そのプロジェクトでの保存先を返す。
export function useDocumentDrafts(request: DocumentRequest, ownerId: string, path: string, documentKey: string, lockedIds: ReadonlySet<string>,
  updateEntry: (entry: DocumentEntry) => void, entries: readonly DocumentListing[],
  { readOnly, locate }: { readOnly: boolean; locate: (projectId: string) => DocumentLocation }) {
  const session = authClient.useSession();
  const sessionChanged = !session.isPending && !session.error && session.data?.user.id !== ownerId;
  const [sessionExpired, setSessionExpired] = useState(false);
  const [draftState, setDraftState] = useState<{ drafts: Record<string, Draft>; errors: Record<string, string> }>({
    drafts: {}, errors: {},
  });
  const { drafts, errors } = draftState;
  const setDrafts = useCallback((update: (previous: Record<string, Draft>) => Record<string, Draft>) => {
    setDraftState((previous) => ({ ...previous, drafts: update(previous.drafts) }));
  }, []);
  const setErrors = useCallback((update: (previous: Record<string, string>) => Record<string, string>) => {
    setDraftState((previous) => ({ ...previous, errors: update(previous.errors) }));
  }, []);
  const entriesRef = useRef(entries);
  useLayoutEffect(() => { entriesRef.current = entries; }, [entries]);
  const [ready, setReady] = useState(false);
  const [recoveryError, setRecoveryError] = useState(false);
  const knownDrafts = useRef<Record<string, Draft>>({});
  const recoveryRecords = useRef(new Map<string, RecoveryRecord>());
  const acceptedRecords = useRef(new Map<string, RecoveryRecord>());
  const [recoveryOptions, setRecoveryOptions] = useState<Record<string, RecoveryRecord[]>>({});
  // 下書きを保存するキーの末尾。復旧用に移した記録を上書きしないよう、文書ごとに持つ。
  const writers = useRef(new Map<string, string>());
  const scannedIds = useRef<ReadonlySet<string> | undefined>(undefined);
  const storagePrefix = documentDraftStoragePrefix(ownerId);
  const signedOut = useRef(false);
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());
  const inFlight = useRef(new Set<string>());
  const attempts = useRef(new Map<string, SaveAttempt>());
  const timers = useRef(new Map<string, { draft: Draft; handle: number }>());
  const [conflicts, setConflicts] = useState<Record<string, DocumentEntry>>({});
  const locations = useRef(new Map<string, DocumentLocation>());
  const [moves, setMoves] = useState<Record<string, DocumentMove>>({});
  const left = useRef(false);
  const hasDrafts = Object.keys(drafts).length > 0;

  useEffect(() => {
    const key = documentDraftSignOutKey(ownerId);
    const leave = (discard = false) => {
      if (discard) clearDocumentDraftMemory(ownerId);
      if (signedOut.current) return;
      signedOut.current = true;
      setSessionExpired(true);
      stopWarningAboutMemoryDrafts();
      window.location.replace("/login");
    };
    const localSignOut = (event: Event) => leave(event instanceof CustomEvent && event.detail === "discard");
    const remoteSignOut = (event: StorageEvent) => {
      if (event.key === key && event.newValue) leave(event.newValue === "discard");
    };
    window.addEventListener(key, localSignOut);
    window.addEventListener(documentSessionExpired, localSignOut);
    window.addEventListener("storage", remoteSignOut);
    return () => {
      window.removeEventListener(key, localSignOut);
      window.removeEventListener(documentSessionExpired, localSignOut);
      window.removeEventListener("storage", remoteSignOut);
    };
  }, [ownerId]);

  useEffect(() => {
    if (sessionChanged) window.dispatchEvent(new Event(documentSessionExpired));
  }, [sessionChanged]);

  useEffect(() => {
    let canceled = false;
    queueMicrotask(() => {
      if (canceled) return;
      const recovered: Record<string, RecoveryRecord[]> = {};
      const ids = new Set(documentKey ? documentKey.split(",") : []);
      const scanned = scannedIds.current;
      const allowed = new Set([...ids].filter((id) => !scanned?.has(id)));
      scannedIds.current = ids;
      try {
        for (const key of allowed.size || !scanned ? documentDraftKeys(ownerId, true) : []) {
          const id = key.slice(storagePrefix.length).split("/")[0];
          // 画面を開いたときは、このプロジェクトで書いたあと一覧から消えた文書の下書きも拾う。
          const missing = !scanned && !ids.has(id);
          if (!allowed.has(id) && !missing || key === recoveryRecords.current.get(id)?.key) continue;
          const record = readRecoveryRecord(key);
          if (record && (!missing || record.path === path)) (recovered[id] ??= []).push(record);
        }
      } catch {
        setRecoveryError(true);
      }
      for (const options of Object.values(recovered)) options.sort((a, b) => b.changedAt - a.changedAt);
      setRecoveryOptions((previous) => {
        const next = { ...previous, ...recovered };
        for (const id of allowed) next[id] = recovered[id] ?? [];
        return next;
      });
      setReady(true);
    });
    return () => { canceled = true; };
  }, [documentKey, ownerId, storagePrefix, path]);

  const writeDraft = useCallback((id: string, draft: Draft) => {
    if (signedOut.current) return;
    const writer = writers.current.get(id) ?? crypto.randomUUID();
    writers.current.set(id, writer);
    const key = `${storagePrefix}${id}/${writer}`;
    const changedAt = Date.now();
    const attempt = attempts.current.get(id);
    const value = JSON.stringify({ draft, changedAt, attempt, path: locations.current.get(id)?.path ?? path });
    if (!writeDocumentDraft(key, value)) queueMicrotask(() => setRecoveryError(true));
    recoveryRecords.current.set(id, { key, value, changedAt, draft, attempt });
  }, [storagePrefix, path]);

  const removeRecovery = useCallback((id: string, record: RecoveryRecord) => {
    try {
      if (readDocumentDraft(record.key) === record.value) removeDocumentDraft(record.key);
      setRecoveryOptions((previous) => ({ ...previous, [id]: previous[id]?.filter((item) => item.key !== record.key) ?? [] }));
    } catch {
      setRecoveryError(true);
    }
  }, []);

  // 別のタブや、画面を離れている間のログアウト前の確認などで破棄された下書きは、この画面からも消して保存させない。
  function dropDiscardedDrafts() {
    for (const id of Object.keys(drafts)) {
      const record = recoveryRecords.current.get(id);
      if (!record || !isRemovedRecord(record)) continue;
      recoveryRecords.current.delete(id);
      // 復旧元の下書きが別に残っていれば、一緒に消さず、もう一度復旧できるようにする。
      acceptedRecords.current.delete(id);
      setMoves((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
      discard(id);
    }
  }
  const syncDiscardedDrafts = useEffectEvent(dropDiscardedDrafts);
  // 下の effect が下書きを書き直すと破棄されたことが分からなくなるため、先に確かめる。
  useLayoutEffect(() => {
    syncDiscardedDrafts();
    const onStorage = () => syncDiscardedDrafts();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useLayoutEffect(() => {
    if (!ready) return;
    function persist() {
      if (signedOut.current) return;
      const previous = knownDrafts.current;
      try {
        for (const [id, draft] of Object.entries(drafts)) {
          if (previous[id] === draft && recoveryRecords.current.get(id)?.attempt === attempts.current.get(id)) continue;
          writeDraft(id, draft);
        }
        for (const id of Object.keys(previous)) {
          if (drafts[id]) continue;
          const old = recoveryRecords.current.get(id);
          if (old && readDocumentDraft(old.key) === old.value) {
            try { removeDocumentDraft(old.key); } catch { queueMicrotask(() => setRecoveryError(true)); }
          }
          recoveryRecords.current.delete(id);
          const accepted = acceptedRecords.current.get(id);
          if (accepted) {
            acceptedRecords.current.delete(id);
            queueMicrotask(() => removeRecovery(id, accepted));
          }
        }
        knownDrafts.current = drafts;
      } catch {
        queueMicrotask(() => setRecoveryError(true));
      }
    }
    persist();
    window.addEventListener("pagehide", persist);
    return () => window.removeEventListener("pagehide", persist);
  }, [drafts, ready, removeRecovery, writeDraft]);

  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (event: BeforeUnloadEvent) => { if (!signedOut.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDrafts]);

  function recover(id: string, record: RecoveryRecord, expectedRevision: number) {
    if (lockedIds.has(id) || drafts[id] || inFlight.current.has(id)) return;
    try {
      if (readDocumentDraft(record.key) !== record.value) {
        setErrors((previous) => ({ ...previous, [id]: "この下書きは別のタブで更新されました。画面を開き直してください。" }));
        return;
      }
      acceptedRecords.current.set(id, record);
      const { draft, attempt } = restoreDocumentDraft(record, expectedRevision);
      if (attempt) attempts.current.set(id, attempt);
      setDrafts((previous) => ({ ...previous, [id]: draft }));
      setErrors((previous) => ({ ...previous, [id]: "" }));
    } catch {
      setRecoveryError(true);
    }
  }

  function change(entry: DocumentEntry, content: DocumentContent) {
    if (lockedIds.has(entry.id) || signedOut.current) return;
    const mustResolveSave = inFlight.current.has(entry.id) || attempts.current.has(entry.id) || Boolean(conflicts[entry.id]);
    setDrafts((previous) => {
      const next = { ...previous };
      if (!mustResolveSave && entry.title === content.title && entry.body === content.body) {
        delete next[entry.id];
      } else {
        next[entry.id] = { ...content, revision: previous[entry.id]?.revision ?? entry.revision };
      }
      return next;
    });
    setErrors((previous) => ({ ...previous, [entry.id]: "" }));
  }

  function resume(entry: DocumentEntry) {
    updateEntry(entry);
    setDrafts((previous) => {
      const draft = previous[entry.id];
      if (!draft) return previous;
      const next = { ...previous, [entry.id]: { ...draft, revision: entry.revision } };
      if (draft.title === entry.title && draft.body === entry.body) delete next[entry.id];
      return next;
    });
    setConflicts((previous) => {
      const next = { ...previous };
      delete next[entry.id];
      return next;
    });
  }

  function acceptRemote(entry: DocumentEntry) {
    updateEntry(entry);
    discard(entry.id);
  }

  // 画面を離れたあとは下書きを片付ける effect が動かないため、保存できた分をここで消す。
  function forgetSavedDraft(id: string) {
    try {
      for (const record of [recoveryRecords.current.get(id), acceptedRecords.current.get(id)]) {
        if (record && readDocumentDraft(record.key) === record.value) removeDocumentDraft(record.key);
      }
    } catch {
      setRecoveryError(true);
    }
  }

  // 保存を始めたあとに下書きが破棄されたか。破棄されていたら、続きの保存を送らない。
  function isDiscarded(id: string) {
    const record = recoveryRecords.current.get(id);
    return !record || isRemovedRecord(record);
  }

  // 編集中に別のプロジェクトへ移された文書は、移動先へ同じ保存要求を送り直す。
  async function saveWhereMoved(id: string, draft: Draft, attempt: SaveAttempt) {
    // 破棄したあとに書き始めた編集があっても、破棄した内容は送り直さない。
    const isAbandoned = () => attempts.current.get(id) !== attempt || isDiscarded(id);
    for (let relocations = 0; ; relocations++) {
      try {
        return await sendSave(locations.current.get(id)?.request ?? request, id, attempt, isAbandoned);
      } catch (failure) {
        const project = failure instanceof DocumentRequestError ? failure.movedTo : undefined;
        if (!project || relocations === maxRelocations || isAbandoned()) throw failure;
        locations.current.set(id, locate(project.id));
        setMoves((previous) => ({ ...previous, [id]: { title: attempt.title, project } }));
        // ログアウト前の確認から移動先を開けるよう、下書きが覚えているパスも書き換える。
        try {
          writeDraft(id, knownDrafts.current[id] ?? draft);
        } catch {
          setRecoveryError(true);
        }
      }
    }
  }

  async function save(id: string, draft: Draft | undefined = drafts[id]) {
    if (signedOut.current || lockedIds.has(id) || !draft || inFlight.current.has(id) || conflicts[id]) return;
    // 別のタブでの破棄の知らせが届く前に、自動保存の時間が来ることがある。
    const stored = recoveryRecords.current.get(id);
    if (stored && isRemovedRecord(stored)) {
      dropDiscardedDrafts();
      return;
    }
    const title = draft.title.trim();
    const previousAttempt = attempts.current.get(id);
    if (!previousAttempt && (title.includes("\u0000") || draft.body.includes("\u0000"))) {
      setErrors((previous) => ({ ...previous, [id]: "タイトルまたは本文に保存できない NUL 文字が含まれています。" }));
      return;
    }
    if (!previousAttempt && (!title || title.length > 120 || new TextEncoder().encode(draft.body).length > maxBytes)) {
      setErrors((previous) => ({
        ...previous,
        [id]: !title || title.length > 120 ? "タイトルは1〜120文字で入力してください。" : "本文は512 KiB以内で入力してください。",
      }));
      return;
    }
    const attempt = previousAttempt ?? { requestId: crypto.randomUUID(), baseRevision: draft.revision, title, body: draft.body };
    attempts.current.set(id, attempt);
    try {
      writeDraft(id, draft);
    } catch {
      setRecoveryError(true);
    }
    let savedRevision: number | undefined;
    inFlight.current.add(id);
    setSavingIds(new Set(inFlight.current));
    setErrors((previous) => ({ ...previous, [id]: "" }));
    try {
      const { status, data } = await saveWhereMoved(id, draft, attempt);
      const saved: DocumentEntry = data;
      attempts.current.delete(id);
      updateEntry(saved);
      if (status === 409) {
        // 保存の途中で下書きが破棄されていれば、解決する競合はない。
        if (!recoveryRecords.current.has(id)) return;
        setDrafts((previous) => ({ ...previous }));
        setConflicts((previous) => ({ ...previous, [id]: saved }));
        return;
      }

      savedRevision = saved.revision;
      setDrafts((previous) => {
        const current = previous[id];
        if (!current) return previous;
        const next = { ...previous, [id]: { ...current, revision: saved.revision } };
        if (current.title.trim() === saved.title && current.body === saved.body) delete next[id];
        return next;
      });
    } catch (failure) {
      const rejected = failure instanceof DocumentRequestError &&
        failure.status >= 400 && failure.status < 500;
      if (rejected) attempts.current.delete(id);
      const baseline = entriesRef.current.find((entry) => entry.id === id);
      const message = failure instanceof Error ? failure.message : "保存に失敗しました。";
      setDraftState((previous) => {
        const current = previous.drafts[id];
        if (!current) return previous;
        const errors = { ...previous.errors };
        if (rejected && matchesLoadedDocument(current, baseline)) {
          const drafts = { ...previous.drafts };
          delete drafts[id];
          delete errors[id];
          return { drafts, errors };
        }
        errors[id] = message;
        return { drafts: rejected ? { ...previous.drafts } : previous.drafts, errors };
      });
    } finally {
      inFlight.current.delete(id);
      setSavingIds(new Set(inFlight.current));
    }
    if (savedRevision === undefined || !left.current || isDiscarded(id)) return;
    // 保存の途中で画面を離れた場合、その間の編集を保存するタイマーはもう動かない。
    const latest = knownDrafts.current[id];
    if (latest && (latest.title.trim() !== attempt.title || latest.body !== attempt.body)) {
      await save(id, { ...latest, revision: savedRevision });
    } else {
      forgetSavedDraft(id);
    }
  }

  const autosave = useEffectEvent(save);
  useEffect(() => {
    const scheduled = timers.current;
    for (const [id, timer] of scheduled) {
      if (timer.draft === drafts[id] && !lockedIds.has(id) && !savingIds.has(id) && !errors[id] && !conflicts[id]) continue;
      window.clearTimeout(timer.handle);
      scheduled.delete(id);
    }
    for (const [id, draft] of Object.entries(drafts)) {
      if (lockedIds.has(id) || scheduled.has(id) || savingIds.has(id) || errors[id] || conflicts[id]) continue;
      const handle = window.setTimeout(() => {
        scheduled.delete(id);
        void autosave(id);
      }, 1000);
      scheduled.set(id, { draft, handle });
    }
  }, [drafts, lockedIds, savingIds, errors, conflicts]);

  useEffect(() => {
    const retryOnReconnect = () => setErrors((previous) => {
      const next = { ...previous };
      for (const id of attempts.current.keys()) delete next[id];
      return next;
    });
    window.addEventListener("online", retryOnReconnect);
    return () => window.removeEventListener("online", retryOnReconnect);
  }, [setErrors]);

  useEffect(() => {
    const scheduled = timers.current;
    left.current = false;
    return () => {
      left.current = true;
      // 自動保存を待っている編集は、画面を離れるときにすぐ保存する。
      const waiting = [...scheduled];
      scheduled.clear();
      for (const [id, { handle }] of waiting) {
        window.clearTimeout(handle);
        void autosave(id);
      }
    };
  }, []);

  function discard(id: string) {
    attempts.current.delete(id);
    function remove<T>(previous: Record<string, T>) {
      const remaining = { ...previous };
      delete remaining[id];
      return remaining;
    }
    setDrafts(remove);
    setErrors(remove);
    setConflicts(remove);
  }

  // 削除や別のプロジェクトへの移動で一覧から消え、保存も止まった文書。この画面にはもう解決する場所がない。
  const strandedKey = Object.keys(drafts).filter((id) => (conflicts[id] || errors[id]) &&
    !savingIds.has(id) && !entries.some((entry) => entry.id === id)).join(",");

  // この画面で保存できなくなった下書きを、確認と破棄ができるよう復旧用の下書きへ移す。
  // 編集中に閲覧のみへ変わった人の下書きすべてと、strandedKey の文書が対象。
  const setAsideDrafts = useEffectEvent(() => {
    const stranded = strandedKey.split(",");
    for (const id of Object.keys(drafts)) {
      if (inFlight.current.has(id) || !readOnly && !stranded.includes(id)) continue;
      // 通信が切れて止まった保存は、つながったときに自動で送り直す。
      if (!readOnly && !conflicts[id] && attempts.current.has(id) && !navigator.onLine) continue;
      const record = recoveryRecords.current.get(id);
      if (!record) continue;
      // 移動先や別のタブで先に復旧か破棄を済ませていれば、記録も知らせも残さない。
      const resolved = !readOnly && !isStoredRecord(record);
      // 先に外しておき、下書きを片付ける effect に保存済みの記録を消させない。
      recoveryRecords.current.delete(id);
      writers.current.delete(id);
      if (!resolved) {
        setRecoveryOptions((previous) => ({
          ...previous, [id]: [record, ...(previous[id] ?? []).filter((item) => item.key !== record.key)],
        }));
      }
      setMoves((previous) => {
        if (!previous[id]) return previous;
        const next = { ...previous, [id]: { ...previous[id], record } };
        if (resolved) delete next[id];
        return next;
      });
      discard(id);
    }
  });
  useEffect(() => {
    if (ready && hasDrafts && (readOnly ? !savingIds.size : strandedKey)) queueMicrotask(setAsideDrafts);
  }, [readOnly, ready, hasDrafts, savingIds, strandedKey]);

  // 復旧用に残した下書きが移動先や別のタブで片付いたら、下書きの表示と「保存できていません」の知らせも消す。
  useEffect(() => {
    const forgetResolved = () => {
      setMoves((previous) => {
        const remaining = Object.entries(previous).filter(([, { record }]) => !record || isStoredRecord(record));
        return remaining.length === Object.keys(previous).length ? previous : Object.fromEntries(remaining);
      });
      setRecoveryOptions((previous) => Object.values(previous).some((records) => records.some(isRemovedRecord))
        ? Object.fromEntries(Object.entries(previous).map(([id, records]) => [id, records.filter((record) => !isRemovedRecord(record))]))
        : previous);
    };
    queueMicrotask(forgetResolved);
    window.addEventListener("storage", forgetResolved);
    return () => window.removeEventListener("storage", forgetResolved);
  }, []);

  function purgeDrafts(id: string) {
    discard(id);
    recoveryRecords.current.delete(id);
    acceptedRecords.current.delete(id);
    setRecoveryOptions((previous) => {
      const remaining = { ...previous };
      delete remaining[id];
      return remaining;
    });
    return tryPurgeDocumentDrafts(ownerId, id);
  }

  return { drafts, savingIds, errors, conflicts, recoveryError, recoveryOptions, moves, recover, removeRecovery, change, resume, acceptRemote, save, purgeDrafts, sessionExpired: sessionExpired || sessionChanged };
}
