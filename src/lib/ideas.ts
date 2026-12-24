import { z } from "zod";

const text = z.string().regex(/^[^\u0000]*$/, "NUL文字は使えません");
const label = (max: number) => text.trim().min(1, "入力してください").max(max, max + "文字以内で入力してください");
export const groupName = label(50);
export const maxProjectBytes = 2 * 1024 * 1024;
export const projectName = label(100);
export const idea = z.object({
  id: z.uuid(),
  version: z.int().positive().optional(),
  authorId: text.min(1).max(128).optional(),
  title: label(100),
  body: text.max(2000, "内容は2000文字以内で入力してください"),
  category: text.trim().max(30, "分類は30文字以内で入力してください").transform(v => v === "未分類" ? "" : v),
  group: z.uuid().nullable(),
  x: z.number(),
  y: z.number(),
});
const file = z.object({
  id: z.uuid(),
  parent: z.uuid().nullable(),
  name: projectName,
  deleted: z.boolean(),
});
export const connectionSide = z.enum(["left", "right", "top", "bottom"]);
export const tree = z.array(z.discriminatedUnion("kind", [
  file.extend({ kind: z.literal("folder") }),
  file.extend({
    kind: z.literal("board"),
    nodes: z.array(idea).max(3000),
    groups: z.array(z.object({
      version: z.int().positive().optional(), id: z.uuid(), name: groupName, parent: z.uuid().nullish(),
    })).max(1000),
    edges: z.array(z.object({
      source: z.uuid(),
      target: z.uuid(),
      sourceHandle: connectionSide.optional(),
      targetHandle: connectionSide.optional(),
      bidirectional: z.boolean().optional(),
    })).max(10000),
  }),
])).max(1000).refine(items => {
  const files = new Map(items.map(item => [item.id, item]));
  if (files.size !== items.length) return false;
  const checked = new Set<string>();
  for (const item of items) {
    let current = item;
    const path = new Set<string>();
    while (current.parent && !checked.has(current.id)) {
      if (path.has(current.id)) return false;
      path.add(current.id);
      const parent = files.get(current.parent);
      if (parent?.kind !== "folder" || (parent.deleted && !current.deleted)) return false;
      current = parent;
    }
    path.forEach(id => checked.add(id));
    if (item.kind === "folder") continue;
    const nodes = new Set(item.nodes.map(n => n.id));
    const groups = new Set(item.groups.map(g => g.id));
    if (nodes.size !== item.nodes.length || groups.size !== item.groups.length ||
        item.nodes.some(n => groups.has(n.id) || (n.group && !groups.has(n.group)))) return false;
    const parents = new Map(item.groups.map(g => [g.id, g.parent]));
    const verified = new Set<string>();
    for (const group of item.groups) {
      const ancestors = new Set<string>();
      let id: string | null | undefined = group.id;
      while (id && !verified.has(id)) {
        if (!parents.has(id) || ancestors.has(id)) return false;
        ancestors.add(id);
        id = parents.get(id);
      }
      ancestors.forEach(key => verified.add(key));
    }
    const pairs = new Set<string>();
    for (const { source, target } of item.edges) {
      const key = [source, target].sort().join("/");
      if (source === target || !nodes.has(source) || !nodes.has(target) || pairs.has(key)) return false;
      pairs.add(key);
    }
  }
  return true;
});
export type Item = z.infer<typeof tree>[number];
export type Board = Extract<Item, { kind: "board" }>;
export type Idea = z.infer<typeof idea>;
