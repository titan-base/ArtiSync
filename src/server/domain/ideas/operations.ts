import { OperationError } from "../workspaces/errors";
import type { Board, Idea, IdeaScope, Item } from "./ideas";

type Edge = Board["edges"][number];
type Group = Board["groups"][number];
type Expected = { id: string; expectedVersion: number };
type Move = Expected & Pick<Idea, "x" | "y">;
export type Command =
  | { type: "create-node"; node: Idea }
  | { type: "update-node"; node: Idea; expectedVersion: number }
  | { type: "move-nodes"; nodes: Move[] }
  | { type: "delete-nodes"; nodes: Expected[] }
  | { type: "connect-edge" | "disconnect-edge"; edge: Edge }
  | { type: "create-group"; group: Group; nodes: Expected[]; children: Expected[] }
  | ({ type: "rename-group"; name: string } & Expected)
  | ({ type: "ungroup" } & Expected);
export type Operation = Command & { operationId: string; moves?: Move[]; link?: Edge };
export type Colors = Record<string, number>;
export type EventDiff = Pick<Board, "nodes" | "groups" | "edges"> & {
  operationId: string; boardId: string; revision: number; authorColors: Colors;
  removedNodes: string[]; removedGroups: string[]; removedEdges: string[];
};
export type Snapshot = Board & { revision: number; authorColors: Colors };
export type Directory = { files: Item[]; authorColors: Colors };
export type FileChange = {
  kind: Item["kind"]; id: string;
  name?: string; parent?: string | null; position?: number;
} & ({ action: "create" | "patch" } | { action: "delete"; expectedIds: string[] });

export function deletionTargets(files: Item[], id: string, expectedIds: string[]) {
  const ids = new Set([id]);
  for (const key of ids) for (const file of files) if (file.parent === key) ids.add(file.id);
  const expected = new Set(expectedIds);
  if (ids.size !== expected.size || [...ids].some(key => !expected.has(key))) {
    throw new OperationError("conflict", "削除対象の構成が変更されました。最新の状態を確認してやり直してください。");
  }
  return [...ids];
}

export type BoardScope = IdeaScope & { boardId: string };
export type Participant = { userId: string; editingNodeId: string | null };
export interface Collaboration {
  ownsPersonal(workspaceId: string, userId: string): Promise<boolean>;
  tree(scope: IdeaScope): Promise<Directory>;
  change(scope: IdeaScope, input: FileChange): Promise<Directory>;
  board(scope: BoardScope): Promise<Snapshot>;
  apply(scope: BoardScope, input: Operation): Promise<EventDiff>;
  history(scope: BoardScope, since: number): Promise<EventDiff[]>;
  contains(scope: BoardScope, node: string | null): Promise<number>;
}
export interface Realtime {
  join(key: string, user: string, tab: string, notify: () => void): () => void;
  publish(key: string): void;
  list(key: string): Participant[];
  editing(key: string, user: string, tab: string, node: string | null): void;
}

export class NodeConflict extends OperationError {
  constructor(readonly latest?: Idea) {
    super(latest ? "conflict" : "not-found", latest ? "アイデアが更新されました。" : "アイデアが削除されました。");
  }
}
export function conflict(): never {
  throw new OperationError("conflict", "操作対象が変更されたか、指定した関係が不正です。");
}
const pair = (e: Edge) => [e.source, e.target].sort().join("/");
const index = <T extends { id: string }>(items: T[]) => new Map(items.map(x => [x.id, x]));

// 一回の操作に伴うグループの重なり分離・接続も、同じ変更前の版に対して検査する。
export function decide(board: Snapshot, op: Operation, user: string): EventDiff {
  const original = index(board.nodes);
  const nodes = index(board.nodes);
  const groups = index(board.groups);
  const edges = new Map(board.edges.map(e => [pair(e), e]));
  function update(ref: Expected, patch: Partial<Idea>) {
    const old = original.get(ref.id);
    if (!old || old.version !== ref.expectedVersion) throw new NodeConflict(old);
    const node = nodes.get(ref.id) ?? conflict();
    nodes.set(ref.id, { ...node, ...patch, id: old.id, authorId: old.authorId, version: ref.expectedVersion + 1 });
  }
  function group(ref: Expected) {
    const g = groups.get(ref.id);
    if (!g || g.version !== ref.expectedVersion) return conflict();
    return g;
  }
  function connect(e: Edge) {
    if (e.source === e.target || !nodes.has(e.source) || !nodes.has(e.target)) conflict();
    const old = edges.get(pair(e));
    if (old && (old.source === e.source || old.bidirectional)) conflict();
    edges.set(pair(e), old ? { ...old, bidirectional: true } : e);
  }
  switch (op.type) {
    case "create-node":
      if (nodes.has(op.node.id) || groups.has(op.node.id)) conflict();
      nodes.set(op.node.id, { ...op.node, authorId: user, version: 1 });
      break;
    case "update-node":
      update({ id: op.node.id, expectedVersion: op.expectedVersion }, op.node);
      break;
    case "move-nodes":
      for (const m of op.nodes) update(m, { x: m.x, y: m.y });
      break;
    case "delete-nodes":
      for (const ref of op.nodes) {
        update(ref, {});
        nodes.delete(ref.id);
      }
      for (const [key, e] of edges) if (!nodes.has(e.source) || !nodes.has(e.target)) edges.delete(key);
      break;
    case "connect-edge": connect(op.edge); break;
    case "disconnect-edge":
      if (!edges.delete(pair(op.edge))) conflict();
      break;
    case "create-group": {
      const { id, parent } = op.group;
      if (nodes.has(id) || groups.has(id) || (!op.nodes.length && !op.children.length)) conflict();
      groups.set(id, { ...op.group, version: 1 });
      for (const ref of op.nodes) {
        if (nodes.get(ref.id)?.group !== (parent ?? null)) conflict();
        update(ref, { group: id });
      }
      for (const ref of op.children) {
        const child = group(ref);
        if ((child.parent ?? null) !== (parent ?? null)) conflict();
        groups.set(child.id, { ...child, parent: id, version: ref.expectedVersion + 1 });
      }
      break;
    }
    case "rename-group":
      groups.set(op.id, { ...group(op), name: op.name, version: op.expectedVersion + 1 });
      break;
    case "ungroup": {
      const parent = group(op).parent ?? null;
      groups.delete(op.id);
      for (const g of groups.values()) if (g.parent === op.id)
        groups.set(g.id, { ...g, parent, version: (g.version ?? 1) + 1 });
      for (const n of nodes.values()) if (n.group === op.id)
        update({ id: n.id, expectedVersion: n.version ?? 1 }, { group: parent });
      break;
    }
  }
  for (const m of op.moves ?? []) update(m, { x: m.x, y: m.y });
  if (op.link) {
    if ((op.type !== "create-node" && op.type !== "update-node") ||
        (op.node.id !== op.link.source && op.node.id !== op.link.target)) conflict();
    connect(op.link);
  }
  const used = new Set<string>();
  for (const node of nodes.values()) {
    const path = new Set<string>();
    for (let id = node.group; id && !used.has(id); id = groups.get(id)?.parent ?? null) {
      if (path.has(id) || !groups.has(id)) conflict();
      path.add(id);
    }
    for (const id of path) used.add(id);
  }
  for (const id of groups.keys()) if (!used.has(id)) groups.delete(id);
  if (nodes.size > 3000 || groups.size > 1000 || edges.size > 10000) conflict();
  const oldGroups = index(board.groups);
  const oldEdges = new Set(board.edges);
  return {
    boardId: board.id, operationId: op.operationId, revision: board.revision + 1,
    authorColors: op.type === "create-node" && Object.hasOwn(board.authorColors, user) ? { [user]: board.authorColors[user] } : {},
    nodes: [...nodes.values()].filter(n => n !== original.get(n.id)),
    groups: [...groups.values()].filter(g => g !== oldGroups.get(g.id)),
    edges: [...edges.values()].filter(e => !oldEdges.has(e)),
    removedNodes: board.nodes.filter(n => !nodes.has(n.id)).map(n => n.id),
    removedGroups: board.groups.filter(g => !groups.has(g.id)).map(g => g.id),
    removedEdges: board.edges.map(pair).filter(k => !edges.has(k)),
  };
}
