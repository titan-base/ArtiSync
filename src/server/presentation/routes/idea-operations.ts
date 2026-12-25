import { z } from "zod";
import { connectionSide, groupName, idea, projectName } from "@/lib/ideas";

const id = z.uuid();
const expectedVersion = z.int().positive();
const ref = z.object({ id, expectedVersion });
const move = ref.extend({ x: z.number(), y: z.number() });
const edge = z.object({ source: id, target: id, sourceHandle: connectionSide.optional(),
  targetHandle: connectionSide.optional(), bidirectional: z.boolean().optional() });
const node = idea.omit({ authorId: true, version: true });
export const operation = z.discriminatedUnion("type", [
  z.object({ type: z.literal("create-node"), node }),
  z.object({ type: z.literal("update-node"), node, expectedVersion }),
  z.object({ type: z.literal("move-nodes"), nodes: z.array(move).min(1).max(3000) }),
  z.object({ type: z.literal("delete-nodes"), nodes: z.array(ref).min(1).max(3000) }),
  z.object({ type: z.literal("connect-edge"), edge }),
  z.object({ type: z.literal("disconnect-edge"), edge }),
  z.object({ type: z.literal("create-group"), group: z.object({ id, name: groupName, parent: id.nullish() }),
    nodes: z.array(ref).default([]), children: z.array(ref).default([]) }),
  ref.extend({ type: z.literal("rename-group"), name: groupName }),
  ref.extend({ type: z.literal("ungroup") }),
]).and(z.object({ operationId: id, moves: z.array(move).max(3000).optional(), link: edge.optional() }));
export const patch = z.object({ name: projectName.optional(), parent: id.nullish(), position: z.int().nonnegative().optional() });
export const create = patch.extend({ id: id.default(() => crypto.randomUUID()), name: projectName });
export const presence = z.object({ editingNodeId: id.nullable(), tab: id.optional() });
export const query = z.object({ since: z.coerce.number().int().min(0).max(2147483647).default(0), tab: id.optional() });
export const deletion = z.object({ expectedIds: z.array(id).min(1).max(1000) });
