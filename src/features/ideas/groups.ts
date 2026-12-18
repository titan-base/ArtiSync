import type { Board, Idea } from "@/lib/ideas";
import { width } from "./placement";

type Groups = Board["groups"];
type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };

export function groupHierarchy(groups: Groups) {
  const children = new Map<string, Groups>();
  const ordered = groups.filter(g => !g.parent).map(group => ({ group, depth: 0, path: group.name }));
  for (const group of groups) {
    if (!group.parent) continue;
    const siblings = children.get(group.parent) ?? [];
    siblings.push(group);
    children.set(group.parent, siblings);
  }
  // 幅優先で走査して、同じ深さでは元の兄弟順を維持する。
  for (const { group, depth, path } of ordered) {
    for (const child of children.get(group.id) ?? []) {
      ordered.push({ group: child, depth: depth + 1, path: path + " / " + child.name });
    }
  }
  return ordered;
}

export function pruneGroups(board: Board): Board {
  const parents = new Map(board.groups.map(g => [g.id, g.parent]));
  const used = new Set<string>();
  for (const node of board.nodes) {
    let id = node.group;
    while (id && !used.has(id)) {
      used.add(id);
      id = parents.get(id) ?? null;
    }
  }
  return { ...board, groups: board.groups.filter(g => used.has(g.id)) };
}

// 同じ階層の要素をまとめることで、既存の親子関係を保つ。
export function groupSelection(board: Board, selected: string[], id: string, name: string) {
  const ids = new Set(selected);
  const parents = [
    ...board.nodes.filter(n => ids.has(n.id)).map(n => n.group),
    ...board.groups.filter(g => ids.has(g.id)).map(g => g.parent ?? null),
  ];
  if (parents.length < 2 || parents.some(p => p !== parents[0])) return;
  return {
    ...board,
    groups: [...board.groups.map(g => ids.has(g.id) ? { ...g, parent: id } : g),
      { id, name, parent: parents[0] }],
    nodes: board.nodes.map(n => ids.has(n.id) ? { ...n, group: id } : n),
  };
}

export function ungroup(board: Board, group: Groups[number]): Board {
  const parent = group.parent ?? null;
  return {
    ...board,
    groups: board.groups.filter(g => g.id !== group.id)
      .map(g => g.parent === group.id ? { ...g, parent } : g),
    nodes: board.nodes.map(n => n.group === group.id ? { ...n, group: parent } : n),
  };
}

// 子の枠も一つの矩形として扱い、親の見出しと子の見出しを分ける。
export function groupFrames(groups: Groups, nodes: Idea[], height: (n: Idea) => number,
  place?: (group: Groups[number], frame: Box) => Box) {
  const byId = new Map(groups.map(g => [g.id, g]));
  const children = new Map<string, string[]>();
  const boxes = new Map<string, Box[]>();
  for (const g of groups) {
    children.set(g.id, []);
    boxes.set(g.id, []);
  }
  for (const g of groups) if (g.parent) children.get(g.parent)?.push(g.id);
  for (const n of nodes) if (n.group) {
    boxes.get(n.group)?.push({ x: n.x, y: n.y, width, height: height(n) });
  }
  const frames = new Map<string, Box>();
  function visit(id: string) {
    const members = boxes.get(id)!;
    for (const child of children.get(id)!) {
      const frame = visit(child);
      if (frame) members.push(frame);
    }
    if (!members.length) return;
    const x = Math.min(...members.map(m => m.x)) - 18;
    const y = Math.min(...members.map(m => m.y)) - 44;
    const frame = {
      x, y,
      width: Math.max(...members.map(m => m.x + m.width)) + 18 - x,
      height: Math.max(...members.map(m => m.y + m.height)) + 18 - y,
    };
    const placed = place ? place(byId.get(id)!, frame) : frame;
    frames.set(id, placed);
    return placed;
  }
  for (const g of groups) if (!g.parent) visit(g.id);
  return frames;
}

// 同じ階層の枠から上下左右に抜ける距離を比較し、最小の移動で余白を確保する。
function freeFrame(box: Box, placed: Box[]) {
  const gap = 16;
  const horizontal: [number, number][] = [];
  const vertical: [number, number][] = [];
  let overlaps = false;
  for (const other of placed) {
    const left = other.x - box.width - gap;
    const right = other.x + other.width + gap;
    const top = other.y - box.height - gap;
    const bottom = other.y + other.height + gap;
    const inX = left < box.x && box.x < right;
    const inY = top < box.y && box.y < bottom;
    if (inY) horizontal.push([left, right]);
    if (inX) vertical.push([top, bottom]);
    if (inX && inY) overlaps = true;
  }
  if (!overlaps) return box;
  function nearest(value: number, ranges: [number, number][]) {
    let low = value, high = value;
    ranges.sort((a, b) => a[0] - b[0]);
    for (const [start, end] of ranges) {
      if (start < high && end > high) high = end;
    }
    ranges.sort((a, b) => b[1] - a[1]);
    for (const [start, end] of ranges) {
      if (start < low && end > low) low = start;
    }
    return value - low < high - value ? low : high;
  }
  const x = nearest(box.x, horizontal);
  const y = nearest(box.y, vertical);
  return Math.abs(x - box.x) < Math.abs(y - box.y) ? { ...box, x } : { ...box, y };
}

export function separateGroups(board: Board, height: (n: Idea) => number, changed?: Set<string>) {
  if (board.groups.length < 2 || changed?.size === 0) return board;
  const parents = new Map(board.groups.map(g => [g.id, g.parent]));
  const moving = new Set(changed);
  for (const id of moving) {
    const parent = parents.get(id);
    if (parent) moving.add(parent);
  }
  // 既存の枠を先に確定し、移動・作成した枠を後から配置する。
  const ordered = [...board.groups].sort((a, b) => Number(moving.has(a.id)) - Number(moving.has(b.id)));
  const siblings = new Map<string | null, Box[]>();
  const offsets = new Map<string, Point>();
  groupFrames(ordered, board.nodes, height, (group, frame) => {
    const parent = group.parent ?? null;
    const placed = siblings.get(parent) ?? [];
    // 編集対象とその祖先以外は障害物として扱い、保存済みの座標を変えない。
    const next = !changed || moving.has(group.id) ? freeFrame(frame, placed) : frame;
    placed.push(next);
    siblings.set(parent, placed);
    if (next !== frame) offsets.set(group.id, { x: next.x - frame.x, y: next.y - frame.y });
    return next;
  });
  if (!offsets.size) return board;
  return { ...board, nodes: board.nodes.map(n => {
    let { x, y } = n;
    for (let id = n.group; id; id = parents.get(id) ?? null) {
      const offset = offsets.get(id);
      if (offset) { x += offset.x; y += offset.y; }
    }
    return x === n.x && y === n.y ? n : { ...n, x, y };
  }) };
}

export function moveMembers(board: Board, frames: Map<string, Box>, positions: Record<string, Point>) {
  const parents = new Map(board.groups.map(g => [g.id, g.parent]));
  return board.nodes.map(n => {
    const visited = new Set<string>();
    for (let id = n.group; id; id = parents.get(id) ?? null) {
      if (visited.has(id)) break;
      visited.add(id);
      const frame = frames.get(id);
      const to = positions[id];
      if (frame && to) return { ...n, x: n.x + (to.x - frame.x), y: n.y + (to.y - frame.y) };
    }
    return positions[n.id] ? { ...n, ...positions[n.id] } : n;
  });
}
