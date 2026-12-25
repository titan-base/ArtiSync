import type { Board, Idea } from "@/lib/ideas";
import type { Command, EventDiff, Operation } from "@/server/domain/ideas/operations";

const pair = (e: Board["edges"][number]) => [e.source, e.target].sort().join("/");
const ref = (n: { id: string; version?: number }) => ({ id: n.id, expectedVersion: n.version ?? 1 });
const index = <T extends { id: string }>(items: T[]) => new Map(items.map(x => [x.id, x]));

function merge<T>(rows: T[], changes: T[], removed: string[], key: (x: T) => string) {
  const map = new Map(rows.map(x => [key(x), x]));
  for (const id of removed) map.delete(id);
  for (const x of changes) map.set(key(x), x);
  return [...map.values()];
}

export function mergeDiff(board: Board, event: EventDiff): Board {
  if (board.id !== event.boardId) return board;
  return {
    ...board,
    nodes: merge(board.nodes, event.nodes, event.removedNodes, n => n.id),
    groups: merge(board.groups, event.groups, event.removedGroups, g => g.id),
    edges: merge(board.edges, event.edges, event.removedEdges, pair),
  };
}

export function revisionAction(id: string, revision: number, event: EventDiff) {
  if (event.boardId !== id || event.revision <= revision) return "ignore";
  return event.revision === revision + 1 ? "apply" : "reload";
}

export type Pending = { boardId: string; op: Operation; preview: EventDiff; draft?: Idea };

export function dependsOnNode(op: Operation, id: string) {
  const touches = (edge: Board["edges"][number]) => edge.source === id || edge.target === id;
  if (op.moves?.some(n => n.id === id) || (op.link && touches(op.link))) return true;
  switch (op.type) {
    case "update-node": return op.node.id === id;
    case "move-nodes":
    case "delete-nodes":
    case "create-group": return op.nodes.some(n => n.id === id);
    case "connect-edge":
    case "disconnect-edge": return touches(op.edge);
    default: return false;
  }
}

// Canvas の一回の確定を、付随する座標補正も含む一つの操作にする。
export function plan(before: Board, after: Board, ungroup?: string): Pending | undefined {
  const old = index(before.nodes), next = index(after.nodes);
  const groups = index(before.groups), frames = index(after.groups);
  const added = after.nodes.find(n => !old.has(n.id));
  const deleted = before.nodes.filter(n => !next.has(n.id));
  const created = after.groups.find(g => !groups.has(g.id));
  const renamed = after.groups.find(g => groups.has(g.id) && groups.get(g.id)?.name !== g.name);
  const changed = after.nodes.find(n => {
    const p = old.get(n.id);
    return p && (p.title !== n.title || p.body !== n.body || p.category !== n.category || p.group !== n.group);
  });
  const moves = after.nodes.flatMap(n => {
    const p = old.get(n.id);
    return p && (p.x !== n.x || p.y !== n.y) ? [{ ...ref(n), x: n.x, y: n.y }] : [];
  });
  const links = new Map(before.edges.map(e => [pair(e), e]));
  const remaining = new Set(after.edges.map(pair));
  const removedEdges = before.edges.filter(e => !remaining.has(pair(e)));
  const edge = after.edges.find(e => {
    const p = links.get(pair(e));
    return !p || !!p.bidirectional !== !!e.bidirectional;
  });
  const link = edge && links.has(pair(edge)) ? { source: edge.target, target: edge.source } : edge;
  let command: Command;
  if (added) command = { type: "create-node", node: added };
  else if (deleted.length) command = { type: "delete-nodes", nodes: deleted.map(ref) };
  else if (created) command = { type: "create-group", group: created,
    nodes: after.nodes.filter(n => n.group === created.id).map(ref),
    children: after.groups.filter(g => g.parent === created.id).map(ref) };
  else if (renamed) command = { type: "rename-group", ...ref(renamed), name: renamed.name };
  else if (ungroup) command = { type: "ungroup", ...ref(groups.get(ungroup)!) };
  else if (changed) command = { type: "update-node", node: changed, expectedVersion: changed.version ?? 1 };
  else if (moves.length) command = { type: "move-nodes", nodes: moves };
  else if (link) command = { type: "connect-edge", edge: link };
  else if (removedEdges.length) command = { type: "disconnect-edge", edge: removedEdges[0] };
  else return;
  const operationId = crypto.randomUUID();
  const op: Operation = { ...command, operationId,
    moves: command.type === "move-nodes" ? undefined : moves,
    link: command.type === "connect-edge" ? undefined : link };
  const moved = new Set(moves.map(m => m.id));
  const preview: EventDiff = {
    boardId: before.id, operationId, revision: 0, authorColors: {},
    nodes: after.nodes.flatMap(n => {
      const p = old.get(n.id);
      return !p || p.group !== n.group || changed === n || moved.has(n.id)
        ? [{ ...n, version: (p?.version ?? 0) + 1 }] : [];
    }),
    groups: after.groups.flatMap(g => {
      const p = groups.get(g.id);
      return !p || p.name !== g.name || p.parent !== g.parent ? [{ ...g, version: (p?.version ?? 0) + 1 }] : [];
    }),
    edges: edge ? [edge] : [], removedEdges: removedEdges.map(pair),
    removedNodes: deleted.map(n => n.id), removedGroups: before.groups.filter(g => !frames.has(g.id)).map(g => g.id),
  };
  return { boardId: before.id, op, preview, draft: command.type === "update-node" ? changed : undefined };
}
