import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Transaction } from "../../domain/ai-agents/ports";
import {
  UnknownMethod,
  Problem,
  requireValue,
  confidential,
  edit,
  replace,
  type Scope,
} from "../../domain/ai-agents/types";

const hash = (v: string) => createHash("sha256").update(v).digest("base64url");
const random = () => randomBytes(32).toString("base64url");
const base = { projectId: z.uuid() };
const key = z.string().min(1).max(120);
const reason = z.string().trim().min(1).max(1000);
const body = z.string().min(1).max(50000);
const tools = {
  get_project: z.strictObject(base),
  get_capabilities: z.strictObject(base),
  search_documents: z.strictObject({ ...base, query: z.string().max(200) }),
  get_document: z.strictObject({ ...base, documentId: z.uuid() }),
  propose_document_change: z.strictObject({
    ...base,
    documentId: z.uuid(),
    baseRevision: z.number().int().positive(),
    before: body,
    after: body,
    reason,
    key,
  }),
  create_document_draft: z.strictObject({ ...base, title: key, after: body, reason, key }),
};

export function createMcpService(transaction: Transaction) {
  return {
    challenge: async (actor: string, binding: string) => {
      const nonce = random();
      await transaction(async (t) => {
        await t.purgeChallenges();
        await t.saveChallenge(hash(JSON.stringify([actor, binding, nonce])));
      });
      return nonce;
    },
    consume: (actor: string, binding: string, nonce: string) =>
      transaction(async (t) => (await t.consumeChallenge(hash(JSON.stringify([actor, binding, nonce])))).length === 1),
    projects: (actor: string) => transaction((t) => t.projects(actor)),
    authorize: (s: Scope, writable: boolean, challenge: string) =>
      transaction(async (t) => {
        const a = await t.access(s);
        if (writable) edit(a.edit);
        const code = random();
        await t.authorize(
          s.projectId,
          s.actor,
          process.env.MCP_CLIENT_ID,
          process.env.MCP_REDIRECT_URI,
          writable,
          challenge,
          hash(code),
        );
        await t.audit(s, "mcp-grant");
        return code;
      }),
    exchange: (code: string, verifier: string) =>
      transaction(async (t) => {
        const token = random();
        const grant = (
          await t.exchange(
            hash(token),
            hash(code),
            hash(verifier),
            process.env.MCP_CLIENT_ID,
            process.env.MCP_REDIRECT_URI,
          )
        )[0];
        if (grant)
          return {
            access_token: token,
            token_type: "Bearer",
            expires_in: 3600,
            scope: grant.writable ? "read write" : "read",
          };
      }),
    invoke: (token: string, method: string, params: unknown) =>
      transaction(async (t) => {
        const s = (await t.resolveGrant(hash(token), process.env.MCP_CLIENT_ID, process.env.MCP_REDIRECT_URI))[0];
        if (!s) return null;
        const a = await t.access(s);
        const adapter = t.documents(s);
        const available = Object.keys(tools).filter(
          (k) => (!k.startsWith("create") && !k.startsWith("propose")) || (s.writable && a.edit),
        );
        if (method === "initialize")
          return {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "ArtiSync", version: "1.0" },
          };
        if (method === "ping" || method.startsWith("notifications/")) return {};
        if (method === "tools/list")
          return {
            tools: available.map((name) => ({
              name,
              description: "ArtiSync projectId=" + s.projectId,
              inputSchema: z.toJSONSchema(tools[name as keyof typeof tools]),
            })),
          };
        if (method !== "tools/call") throw new UnknownMethod();
        const { name, arguments: args } = z.object({ name: z.string(), arguments: z.unknown() }).parse(params);
        if (!Object.hasOwn(tools, name)) throw new UnknownMethod();
        edit(available.includes(name));
        const input = tools[name as keyof typeof tools].parse(args) as z.infer<(typeof tools)[keyof typeof tools]>;
        requireValue(input.projectId === s.projectId);
        let result: unknown;
        if ("key" in input) {
          if (confidential(JSON.stringify(input))) throw new Problem(422, "機密情報の可能性があります");
          const target = "documentId" in input ? input.documentId : null;
          const revision = "baseRevision" in input ? input.baseRevision : 0;
          const patch = {
            before: "before" in input ? input.before : "",
            after: input.after,
            title: "title" in input ? input.title.trim() : "",
          };
          if (!patch.after.trim() || (!target && !patch.title)) throw new Problem(422, "本文またはタイトルが空です");
          const request = {
            feature: target ? "change" : "create",
            targetIds: target ? [target] : [],
            instruction: input.reason,
            mode: "single",
            rag: false,
            fingerprint: hash(JSON.stringify(input)),
          };
          const key = "mcp:" + input.key;
          await t.lockKey(s.projectId + key);
          const existing = (await t.findRequest(s.projectId, s.actor, key, request))[0];
          if (existing) {
            if (!existing.matches) throw new Problem(409, "同一キーの異なる依頼です");
            result = { proposalId: existing.id };
          } else {
            const sources = [];
            if (target) {
              const doc = await adapter.get(target);
              if (doc.revision !== revision) throw new Problem(409, "文書が更新されました");
              replace(doc.body, patch);
              sources.push({ id: target, title: doc.title, revision });
            }
            const [run] = await t.externalRun(s.projectId, s.actor, key, request, JSON.stringify(sources), {
              answer: input.reason,
              citations: [],
              patch,
              insufficient: false,
            });
            const [p] = await t.propose(s.projectId, s.actor, run.id, target, revision, patch);
            await t.audit(s, "propose", target ?? undefined, p.id, revision, "mcp");
            result = { proposalId: p.id };
          }
        } else {
          if ("documentId" in input) result = await adapter.get(input.documentId);
          else if ("query" in input)
            result = (await adapter.search(input.query)).map((d) => ({ ...d, body: d.body.slice(0, 300) }));
          else result = { projectId: s.projectId, name: s.name, tools: available };
          if (confidential(JSON.stringify(result))) throw new Problem(422, "機密情報の可能性があります");
          await t.audit(s, name, "documentId" in input ? input.documentId : undefined, undefined, undefined, "mcp");
        }
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      }),
  };
}
export type McpService = ReturnType<typeof createMcpService>;
