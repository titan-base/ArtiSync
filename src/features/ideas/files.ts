import type { Item } from "@/lib/ideas";

export function expandDestination(files: Item[], collapsed: string[], parent: string | null) {
  if (!parent) return collapsed;
  const parents = new Map(files.map(file => [file.id, file.parent]));
  const path = new Set<string>();
  while (parent && !path.has(parent)) {
    path.add(parent);
    parent = parents.get(parent) ?? null;
  }
  return collapsed.filter(id => !path.has(id));
}

export function descendants(files: Item[], id: string) {
  const ids = new Set([id]);
  for (const parent of ids) {
    for (const file of files) if (file.parent === parent) ids.add(file.id);
  }
  return ids;
}

export type Drop = { id: string; zone: "before" | "inside" | "after" | "end" };

export function moveItem(files: Item[], id: string, parent: string | null, drop?: Drop) {
  const item = files.find(f => f.id === id && !f.deleted);
  if (!item || drop?.id === id) return files;
  if (parent && (descendants(files, id).has(parent) ||
    !files.some(f => f.id === parent && !f.deleted && f.kind === "folder"))) return files;
  const next = files.filter(f => f.id !== id);
  let index = next.length;
  if (drop && (drop.zone === "before" || drop.zone === "after")) {
    index = next.findIndex(f => f.id === drop.id && !f.deleted);
    if (index < 0) return files;
    if (drop.zone === "after") index++;
  }
  next.splice(index, 0, { ...item, parent });
  if (parent === item.parent && next.every((f, i) => f.id === files[i].id)) return files;
  return next;
}
