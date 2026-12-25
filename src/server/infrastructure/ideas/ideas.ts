import { and, asc, eq, gt, lte, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { ideaAuthorColors as colors, ideaBoards as boards, ideaEdges as edges, ideaFolders as folders,
  ideaGroups as groups, ideaNodes as nodes, ideaOperations as operations, projects, member, organization } from "@/db/schema";
import type { Board, IdeaScope, Item } from "../../domain/ideas/ideas";
import { conflict, decide, deletionTargets, type BoardScope, type Collaboration, type Directory, type Snapshot } from "../../domain/ideas/operations";
import { OperationError } from "../../domain/workspaces/errors";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const missing = () => new OperationError("not-found", "対象が見つかりません。");
const active = (t: typeof folders | typeof boards, s: IdeaScope) =>
  and(eq(t.workspaceId, s.workspaceId), eq(t.projectId, s.projectId), isNull(t.deletedAt));
const selected = (s: BoardScope) => and(active(boards, s), eq(boards.id, s.boardId));

async function write<T>(scope: IdeaScope, action: (tx: Tx) => Promise<T>) {
  try {
    return await db.transaction(async tx => {
      const [actor] = await tx.select().from(member).where(and(eq(member.organizationId, scope.workspaceId),
        eq(member.userId, scope.userId))).for("share");
      if (!actor) throw missing();
      if (actor.role === "observer") throw new OperationError("forbidden", "閲覧のみです。");
      return action(tx);
    });
  } catch (error) {
    if (error instanceof Error && error.cause instanceof Error && "code" in error.cause &&
      ["23505", "23503"].includes(String(error.cause.code))) conflict();
    throw error;
  }
}

async function palette(tx: Tx, projectId: string) {
  const rows = await tx.select().from(colors).where(eq(colors.projectId, projectId));
  return Object.fromEntries(rows.map(c => [c.userId, c.colorId]));
}
function boardFile(b: typeof boards.$inferSelect): Board {
  return { id: b.id, parent: b.folderId, name: b.name, kind: "board", deleted: false, nodes: [], groups: [], edges: [] };
}
async function directory(tx: Tx, s: IdeaScope): Promise<Directory> {
  const dirs = await tx.select().from(folders).where(active(folders, s));
  const list = await tx.select().from(boards).where(active(boards, s));
  const files = [
    ...dirs.map((f): Item & { position: number } => ({ kind: "folder", name: f.name, id: f.id, parent: f.parentId, deleted: false, position: f.position })),
    ...list.map(b => ({ ...boardFile(b), position: b.position })),
  ].sort((a,b) => a.position - b.position);
  return { files, authorColors: await palette(tx, s.projectId) };
}

async function snapshot(tx: Tx, b: typeof boards.$inferSelect): Promise<Snapshot> {
  const cards = await tx.select().from(nodes).where(eq(nodes.boardId, b.id));
  const frames = await tx.select().from(groups).where(eq(groups.boardId, b.id));
  const links = await tx.select().from(edges).where(eq(edges.boardId, b.id));
  return {
    ...boardFile(b), revision: b.revision, authorColors: await palette(tx, b.projectId),
    nodes: cards.map(({ id, title, category, body, x, y, groupId, authorId, version }) =>
      ({ id, title, category, body, x, y, group: groupId, authorId: authorId ?? undefined, version })),
    groups: frames.map(({ id, name, parentId, version }) => ({ id, name, parent: parentId, version })),
    edges: links.map(e => ({
      source: e.sourceId, target: e.targetId, bidirectional: e.bidirectional,
      sourceHandle: e.sourceHandle ?? undefined, targetHandle: e.targetHandle ?? undefined,
    })) as Board["edges"],
  };
}

export const ideaRepository: Collaboration = {
  async ownsPersonal(workspaceId, userId) {
    const [owner] = await db.select({ id: organization.id }).from(organization).where(and(
      eq(organization.id, workspaceId), eq(organization.kind, "personal"), eq(organization.personalOwnerId, userId)));
    return !!owner;
  },
  tree: s => db.transaction(tx => directory(tx, s), { isolationLevel: "repeatable read" }),
  change: (s, input) => write(s, async tx => {
    const { projectId, workspaceId } = s;
    const [project] = await tx.select().from(projects).where(and(eq(projects.id, projectId),
      eq(projects.workspaceId, workspaceId))).for("no key update");
    if (!project) throw missing();
    const { files } = await directory(tx, s);
    const { id, kind, action, parent, position, name } = input;
    const old = files.find(f => f.id === id);
    if (action !== "create" && old?.kind !== kind) throw missing();
    if (action === "create" && (old || files.length >= 1000)) conflict();
    for (let p = parent; p;) {
      const folder = files.find(f => f.id === p);
      if (p === id || folder?.kind !== "folder") return conflict();
      p = folder.parent;
    }
    const now = new Date();
    if (action === "delete") {
      const ids = deletionTargets(files, id, input.expectedIds);
      for (const t of [boards, folders]) await tx.update(t).set({ deletedAt: now, updatedAt: now })
        .where(and(active(t, s), inArray(t.id, ids)));
    } else {
      const order = files.filter(f => f.id !== id);
      const at = Math.min(position ?? (old ? files.indexOf(old) : files.length), order.length);
      if (action === "create") {
        const row = { id, workspaceId, projectId, name: name ?? conflict(), position: at };
        if (kind === "folder") await tx.insert(folders).values({ ...row, parentId: parent });
        else await tx.insert(boards).values({ ...row, folderId: parent });
      } else {
        const fields = { name, updatedAt: now, position: at };
        if (kind === "folder") await tx.update(folders).set({ ...fields, parentId: parent }).where(and(active(folders, s), eq(folders.id, id)));
        else await tx.update(boards).set({ ...fields, folderId: parent }).where(and(active(boards, s), eq(boards.id, id)));
      }
      for (const [i, f] of order.entries()) {
        const target = i >= at ? i + 1 : i;
        if ("position" in f && f.position === target) continue;
        const table = f.kind === "folder" ? folders : boards;
        await tx.update(table).set({ position: target }).where(and(active(table, s), eq(table.id, f.id)));
      }
    }
    return directory(tx, s);
  }),
  board: s => db.transaction(async tx => {
    const [b] = await tx.select().from(boards).where(selected(s));
    if (!b) throw missing();
    return snapshot(tx, b);
  }, { isolationLevel: "repeatable read" }),
  apply: (s, op) => write(s, async tx => {
    const { projectId, boardId, userId } = s;
    // 色の初回採番とツリー変更は同じ順序でロックする。
    if (op.type === "create-node") await tx.select().from(projects).where(eq(projects.id, projectId)).for("no key update");
    const [b] = await tx.select().from(boards).where(selected(s)).for("update");
    if (!b) throw missing();
    const [prior] = await tx.select().from(operations).where(and(eq(operations.boardId, boardId),
      eq(operations.operationId, op.operationId)));
    if (prior) return prior.diff;
    const current = await snapshot(tx, b);
    if (op.type === "create-node" && !Object.hasOwn(current.authorColors, userId)) {
      const colorId = Object.keys(current.authorColors).length % 8;
      await tx.insert(colors).values({ projectId, userId, colorId });
      current.authorColors[userId] = colorId;
    }
    const diff = decide(current, op, userId);
    const now = new Date();
    for (const g of diff.groups) if (g.version === 1)
      await tx.insert(groups).values({ id: g.id, name: g.name, boardId, parentId: g.parent });
    for (const g of diff.groups) if (g.version !== 1)
      await tx.update(groups).set({ name: g.name, parentId: g.parent, version: g.version })
        .where(and(eq(groups.boardId, boardId), eq(groups.id, g.id)));
    for (const n of diff.nodes) {
      const fields = { title: n.title, body: n.body, category: n.category, x: n.x, y: n.y,
        groupId: n.group, version: n.version, updatedBy: userId, updatedAt: now };
      if (n.version === 1) await tx.insert(nodes).values({ ...fields, id: n.id, boardId, authorId: userId });
      else await tx.update(nodes).set(fields).where(and(eq(nodes.boardId, boardId), eq(nodes.id, n.id)));
    }
    if (diff.removedNodes.length) await tx.delete(nodes).where(and(eq(nodes.boardId, boardId), inArray(nodes.id, diff.removedNodes)));
    if (diff.removedGroups.length) await tx.delete(groups).where(and(eq(groups.boardId, boardId), inArray(groups.id, diff.removedGroups)));
    const link = (a: string, b: string) => and(eq(edges.boardId, boardId), eq(edges.sourceId, a), eq(edges.targetId, b));
    if (op.type === "disconnect-edge") {
      const { source, target } = op.edge;
      await tx.delete(edges).where(link(source, target));
      await tx.delete(edges).where(link(target, source));
    }
    for (const e of diff.edges) {
      if (current.edges.some(x => x.source === e.source && x.target === e.target))
        await tx.update(edges).set({ bidirectional: true }).where(link(e.source, e.target));
      else await tx.insert(edges).values({ boardId, sourceId: e.source, targetId: e.target,
        sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, bidirectional: e.bidirectional });
    }
    await tx.update(boards).set({ revision: diff.revision, updatedAt: now }).where(selected(s));
    await tx.insert(operations).values({ boardId, actorId: userId, operationId: op.operationId, revision: diff.revision, diff });
    const cutoff = diff.revision - 500;
    if (cutoff > 0) await tx.delete(operations)
      .where(and(eq(operations.boardId, boardId), lte(operations.revision, cutoff)));
    return diff;
  }),
  async history(s, since) {
    const rows = await db.select({ diff: operations.diff }).from(operations)
      .innerJoin(boards, eq(boards.id, operations.boardId))
      .where(and(selected(s), gt(operations.revision, since))).orderBy(asc(operations.revision)).limit(100);
    return rows.map(r => r.diff);
  },
  async contains(s, node) {
    const [b] = await db.select({ revision: boards.revision }).from(boards).where(selected(s));
    if (!b) throw missing();
    if (node) {
      const [n] = await db.select({ id: nodes.id }).from(nodes).where(and(eq(nodes.boardId, s.boardId), eq(nodes.id, node)));
      if (!n) conflict();
    }
    return b.revision;
  },
};
