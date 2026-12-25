import type { Item } from "@/lib/ideas";

export type IdeaMember = { id: string; name: string };
export type AuthorColor = { bg: string; border: string; dot: string };
export type AuthorInfo = { id: string; name: string; color: AuthorColor };

// 提案者ごとの背景色・枠線色・参加者バッジ色。先頭は個人用と同じ水色。
export const authorPalette: readonly AuthorColor[] = [
  { bg: "#e1f2ff", border: "#add8f9", dot: "#3b82f6" },
  { bg: "#e3f8ec", border: "#9ee2bd", dot: "#16a34a" },
  { bg: "#efe8ff", border: "#cbb6fb", dot: "#7c3aed" },
  { bg: "#ffece1", border: "#fac4a5", dot: "#ea580c" },
  { bg: "#fef8d8", border: "#f5df86", dot: "#ca8a04" },
  { bg: "#fde8f3", border: "#f6b5d8", dot: "#db2777" },
  { bg: "#dff7f8", border: "#99dee3", dot: "#0891b2" },
  { bg: "#f1efe6", border: "#d3cbb8", dot: "#78716c" },
];

// プロジェクト内で利用者ごとに一貫した色を割り当てる。
export function buildAuthorMap(
  members: readonly IdeaMember[],
  files: readonly Item[],
  currentUser: IdeaMember,
  colors: Record<string, number> = {},
) {
  const names = new Map<string, string>();
  for (const member of members) names.set(member.id, member.name);
  if (!names.has(currentUser.id)) names.set(currentUser.id, currentUser.name);

  const ids: string[] = [...names.keys()].sort();
  const seen = new Set(ids);
  const extras: string[] = [];
  for (const item of files) {
    if (item.kind !== "board") continue;
    for (const node of item.nodes) {
      if (node.authorId && !seen.has(node.authorId)) {
        seen.add(node.authorId);
        extras.push(node.authorId);
      }
    }
  }
  extras.sort();
  ids.push(...extras);

  const authors = new Map<string, AuthorInfo>();
  ids.forEach((id, index) => {
    authors.set(id, {
      id,
      name: names.get(id) ?? "メンバー",
      color: authorPalette[colors[id] ?? index % authorPalette.length],
    });
  });
  return authors;
}

export function resolveAuthor(
  authors: ReadonlyMap<string, AuthorInfo>,
  authorId: string | undefined,
  fallbackUser: IdeaMember,
): AuthorInfo {
  if (authorId) {
    const found = authors.get(authorId);
    if (found) return found;
  }
  return authors.get(fallbackUser.id) ?? {
    id: fallbackUser.id,
    name: fallbackUser.name,
    color: authorPalette[0],
  };
}

export function connectedMembers(members: readonly IdeaMember[], participants: readonly { userId: string }[]) {
  const known = new Map(members.map(member => [member.id, member]));
  return [...new Set(participants.map(p => p.userId))].map(id => known.get(id) ?? { id, name: "メンバー" });
}
