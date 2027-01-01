import {
  Problem,
  confidential,
  requireValue,
  edit,
  type Scope,
  type Endpoint,
  type Job,
  type Settings,
  type Access,
} from "../../domain/ai-agents/types";
import type { Agents, Store } from "../../domain/ai-agents/ports";
import { github } from "./github";
import { worker } from "./worker";
export function createSessions(deps: Agents) {
  const { transaction, endpoints, limits, mock } = deps;
  const { merges } = github(deps);
  const { guard } = worker(deps);
  return function session(s: Scope) {
    function withAccess<T>(fn: (store: Store, a: Access) => Promise<T>) {
      return transaction(async (t) => fn(t, await t.access(s)));
    }
    const args = [s.projectId, s.actor] as const;
    async function enqueue(t: Store, a: Access, request: Job, key: string, parent?: string, choice?: Endpoint) {
      if (request.shared || !["summary", "search"].includes(request.feature)) edit(a.edit);
      if (confidential(request.instruction)) throw new Problem(422, "機密情報の可能性があるため保存できません");
      if (request.mergeId) {
        edit(a.edit && request.feature === "change");
        requireValue((await merges(t, s.projectId)).find((m) => m.id === request.mergeId));
      }
      const selected =
        request.feature === "search" ? mock : (choice ?? a.settings.overrides[request.feature] ?? a.settings.default);
      for (const id of request.targetIds) await t.documents(s).get(id);
      const run = (await t.enqueue(...args, key, request, selected.provider, selected.model, parent))[0];
      if (!run) throw new Problem(409, "同じキーの別の依頼があります");
      return run;
    }
    return {
      capabilities: () =>
        withAccess(async (t, a) => ({
          targets: [t.documents(s).targetType],
          features: ["summary", "search", ...(a.edit ? ["change", "create", "compare"] : [])],
          endpoints: endpoints(),
          merges: a.edit ? await merges(t, s.projectId) : [],
          grants: await t.grants(...args),
          ...a,
          documents: await t.documentList(s.projectId),
        })),
      settings: () => withAccess(async (t, a) => a.settings),
      grants: () => withAccess((t) => t.grants(...args)),
      revoke: (id: string) =>
        withAccess(async (t) => {
          requireValue((await t.revoke(...args, id))[0]);
          await t.audit(s, "mcp-revoke", id);
          return { id };
        }),
      save: (settings: Settings) =>
        withAccess(async (t, a) => {
          edit(a.manage);
          if (![settings.default, ...Object.values(settings.overrides)].every((e) => limits(e)))
            throw new Problem(422, "利用できない接続先です");
          await t.saveSettings(...args, settings);
          await t.audit(s, "settings");
          return settings;
        }),
      start: (job: Job, key: string) => withAccess((t, a) => enqueue(t, a, job, key)),
      onVersion: (id: string, revision: number) =>
        withAccess(async (t, a) => {
          if (!a.edit || !a.settings.onVersion) return;
          const doc = await t.documents(s).get(id);
          if (doc.revision !== revision) return;
          await t.cancelOlder(s.projectId, id);
          await enqueue(
            t,
            a,
            {
              feature: "compare",
              instruction: "",
              targetIds: [id],
              rag: true,
              mode: "single",
              eventRevision: revision,
            },
            "event:" + id + ":" + revision,
          );
        }),
      regenerate: (id: string, key: string, instruction?: string) =>
        withAccess(async (t, a) => {
          edit(a.edit);
          const old = requireValue((await t.lockRegeneration(...args, id))[0]);
          const run = await enqueue(
            t,
            a,
            { ...old.request, instruction: instruction || old.request.instruction },
            key,
            old.id,
          );
          await t.expireProposal(id);
          await t.audit(s, "regenerate", undefined, id);
          return { id: run.id, status: run.status };
        }),
      runs: (id?: string) =>
        withAccess(async (t) => {
          const rows = await t.visibleRuns(...args, id);
          return id ? requireValue(rows[0]) : rows;
        }),
      cancel: (id: string) =>
        withAccess(async (t) => {
          const cancelled = requireValue((await t.cancel(...args, id))[0]);
          await t.settle(id);
          return cancelled;
        }),
      retry: (id: string, key: string, choice?: Endpoint) =>
        withAccess(async (t, a) => {
          const old = requireValue((await t.lockRun(...args, id))[0]);
          if (old.status !== "Held") throw new Problem(409, "保留中の実行のみ再開可能です");
          await guard(t, s, { ...old, ...choice });
          if (!choice || (old.provider === choice.provider && old.model === choice.model)) {
            const needed = old.request.mode === "multi" ? 3 : old.request.feature === "summary" ? 1 : 2;
            if (old.metrics.length + needed > (old.request.mode === "fixed" ? 1 : 5))
              throw new Problem(409, "推論の残り枠が不足しています。新規実行してください");
            await t.settle(id);
            return (await t.requeue(id))[0];
          }
          await t.supersede(id);
          return enqueue(t, a, old.request, key, id, choice);
        }),
      proposals: () => withAccess(async (t) => t.proposals(s.projectId)),
      decision: (
        id: string,
        action: "approve" | "reject" | "undo",
        revision: number,
        after?: string,
        accept?: boolean,
      ) => transaction((t) => decision(t, s, id, action, revision, after, accept)),
      operations: () => withAccess(async (t, a) => t.operations(...args, a.manage)),
    };
  };
}
export type Session = ReturnType<ReturnType<typeof createSessions>>;
async function decision(
  t: Store,
  s: Scope,
  id: string,
  action: "approve" | "reject" | "undo",
  expected: number,
  after?: string,
  acceptChanged = false,
) {
  edit((await t.access(s)).edit);
  const p = requireValue((await t.lockProposal(s.projectId, id))[0]);
  const undo = action === "undo";
  if (undo && p.revision === 0) throw new Problem(409, "新規作成は取り消せません");
  if (p.status !== (undo ? "Applied" : "Pending") || expected !== p.revision + Number(undo))
    throw new Problem(409, "処理済みか版が異なります");
  if (!undo && action === "approve") edit((await t.access({ ...s, actor: p.actor })).edit);
  let status = "Rejected",
    target = p.document_id,
    revision = expected;
  if (action !== "reject") {
    if (target && !(await t.targetExists(target, s.projectId)).length) {
      await t.expireProposal(id);
      return { status: "Expired" };
    }
    if (!undo && !acceptChanged && p.run_id && (await t.referencesChanged(p.run_id)).length)
      throw new Problem(409, "参照資料が更新されました。再分析するか変更を確認してください");
    const changed = await t.documents(s).apply(target, expected, { ...p.patch, after: after ?? p.patch.after }, undo);
    target = changed.id;
    revision = changed.revision;
    status = undo ? "Undone" : "Applied";
  }
  await t.updateProposal(
    id,
    status,
    {
      ...p.patch,
      after: after ?? p.patch.after,
    },
    target,
  );
  await t.audit(s, action, target ?? undefined, id, revision);
  return { status, revision, target };
}
