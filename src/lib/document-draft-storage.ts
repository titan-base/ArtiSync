const memoryDrafts = new Map<string, string>();

function warnAboutMemoryDrafts(event: BeforeUnloadEvent) {
  if (memoryDrafts.size) event.preventDefault();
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

export function documentDraftKeys(ownerId: string, includeMemoryOnlyOnFailure = false) {
  const prefix = documentDraftStoragePrefix(ownerId);
  const keys = new Set([...memoryDrafts.keys()].filter((key) => key.startsWith(prefix)));
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix)) keys.add(key);
    }
  } catch (error) {
    if (!includeMemoryOnlyOnFailure) throw error;
  }
  return [...keys];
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

export function clearDocumentDraftMemory(ownerId: string) {
  const prefix = documentDraftStoragePrefix(ownerId);
  for (const key of memoryDrafts.keys()) {
    if (key.startsWith(prefix)) memoryDrafts.delete(key);
  }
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

export function discardDocumentDraftsAfterSignOut(ownerId: string) {
  let failed = false;
  for (const draftKey of documentDraftKeys(ownerId, true)) {
    try { removeDocumentDraft(draftKey); } catch { failed = true; }
  }
  clearDocumentDraftMemory(ownerId);
  notifyDocumentSignOut(ownerId, true);
  if (failed) throw new Error("Could not discard document drafts");
}
