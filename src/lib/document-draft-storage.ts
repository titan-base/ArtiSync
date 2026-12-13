const memoryDrafts = new Map<string, string>();

function warnAboutMemoryDrafts(event: BeforeUnloadEvent) {
  if (memoryDrafts.size) event.preventDefault();
}

export function stopWarningAboutMemoryDrafts() {
  window.removeEventListener("beforeunload", warnAboutMemoryDrafts);
}

export function readDocumentDraft(key: string) {
  return memoryDrafts.get(key) ?? localStorage.getItem(key);
}

export function writeDocumentDraft(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    memoryDrafts.delete(key);
    return true;
  } catch {
    memoryDrafts.set(key, value);
    window.addEventListener("beforeunload", warnAboutMemoryDrafts);
    return false;
  }
}

export function removeDocumentDraft(key: string) {
  memoryDrafts.delete(key);
  localStorage.removeItem(key);
}

export function documentDraftStoragePrefix(ownerId: string) {
  return `artisync:document-draft:${encodeURIComponent(ownerId)}:`;
}

function persistentDraftKeys(prefix: string, allowUnavailable: boolean) {
  const keys: string[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch (error) {
    if (!allowUnavailable) throw error;
  }
  return keys;
}

export function documentDraftKeys(ownerId: string, includeMemoryOnlyOnFailure = false) {
  const prefix = documentDraftStoragePrefix(ownerId);
  return [...new Set([
    ...[...memoryDrafts.keys()].filter((key) => key.startsWith(prefix)),
    ...persistentDraftKeys(prefix, includeMemoryOnlyOnFailure),
  ])];
}

export function latestDocumentDraftId(ownerId: string, keys: readonly string[]) {
  const prefix = documentDraftStoragePrefix(ownerId);
  const drafts = keys.flatMap((key) => {
    const id = key.slice(prefix.length).split("/")[0];
    try {
      const { changedAt } = JSON.parse(readDocumentDraft(key) ?? "{}");
      return Number.isFinite(changedAt) ? [{ id, changedAt }] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => b.changedAt - a.changedAt);
  return drafts[0]?.id;
}

export function documentDraftSignOutKey(ownerId: string) {
  return `artisync:document-signout:${encodeURIComponent(ownerId)}`;
}

function clearMemoryByPrefix(prefix: string) {
  for (const key of memoryDrafts.keys()) {
    if (key.startsWith(prefix)) memoryDrafts.delete(key);
  }
}

export function clearDocumentDraftMemory(ownerId: string) {
  clearMemoryByPrefix(documentDraftStoragePrefix(ownerId));
}

export function notifyDocumentSignOut(ownerId: string, discard = false) {
  const key = documentDraftSignOutKey(ownerId);
  const action = discard ? "discard" : "sign-out";
  window.dispatchEvent(new CustomEvent(key, { detail: action }));
  try {
    localStorage.setItem(key, action);
    localStorage.removeItem(key);
  } catch {
    // The local event and session checks still signal sign-out.
  }
}

function purgeDraftsByPrefix(prefix: string) {
  clearMemoryByPrefix(prefix);
  let keys: string[];
  try {
    keys = persistentDraftKeys(prefix, false);
  } catch {
    return "unavailable";
  }
  let failed = false;
  for (const key of keys) {
    try { localStorage.removeItem(key); } catch { failed = true; }
  }
  return failed ? "failed" : "removed";
}

export function purgeDocumentDrafts(ownerId: string, id: string) {
  if (purgeDraftsByPrefix(`${documentDraftStoragePrefix(ownerId)}${id}/`) !== "removed") {
    throw new Error("Could not discard document drafts");
  }
}

export function discardDocumentDraftsAfterSignOut(ownerId: string) {
  const result = purgeDraftsByPrefix(documentDraftStoragePrefix(ownerId));
  notifyDocumentSignOut(ownerId, true);
  if (result === "failed") throw new Error("Could not discard document drafts");
  return result;
}
