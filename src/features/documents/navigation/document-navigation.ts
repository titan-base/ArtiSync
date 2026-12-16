import type { DocumentFolder } from "@/server/domain/documents/documents";

export const documentsPath = "/documents";

export function folderPath(id: string | null) {
  return `${documentsPath}?folder=${id ?? "root"}`;
}

export function entryPath(id: string) {
  return `${documentsPath}?document=${id}`;
}

export function getFolderTrail(folders: DocumentFolder[], id: string | null) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: DocumentFolder[] = [];
  const visited = new Set<string>();
  while (id && !visited.has(id)) {
    visited.add(id);
    const folder = byId.get(id);
    if (!folder) break;
    trail.unshift(folder);
    id = folder.parentId;
  }
  return trail;
}

export function getVaultFolderIds(folders: readonly DocumentFolder[], rootId: string | null) {
  const ids = new Set<string>();
  if (!rootId) return ids;

  const children = new Map<string, string[]>();
  for (const { id, parentId } of folders) {
    if (!parentId) continue;
    const siblings = children.get(parentId) ?? [];
    siblings.push(id);
    children.set(parentId, siblings);
  }

  const pending = [rootId];
  while (pending.length) {
    const id = pending.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    for (const child of children.get(id) ?? []) pending.push(child);
  }
  return ids;
}
