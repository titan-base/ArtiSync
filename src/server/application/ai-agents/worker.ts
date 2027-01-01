import {
  Problem,
  promptVersion,
  edit,
  confidential,
  type Run,
  type Scope,
  type Source,
} from "../../domain/ai-agents/types";
import { analyze, needsVerification } from "./engine";
import type { Agents, Store } from "../../domain/ai-agents/ports";
import { github } from "./github";
export function worker(deps: Agents) {
  const { transaction, provider, diff, limits, concurrency } = deps;
  const { merges } = github(deps);
  async function guard(store: Store, s: Scope, run: Run) {
    const a = await store.access(s);
    if (run.request.shared || !["summary", "search"].includes(run.request.feature)) edit(a.edit);
    const cap = limits(run);
    if (run.request.eventRevision && !a.settings.onVersion) throw new Problem(503, "自動実行が無効です");
    if (run.request.mergeId && run.provider !== "mock" && !a.settings.codeConsents?.includes(run.provider))
      throw new Problem(503, "差分の送信同意が必要です");
    if (!cap || (run.provider !== "mock" && !a.settings.consents.includes(run.provider)))
      throw new Problem(503, "接続設定または文書送信の同意が必要です");
    return { ...cap, projectDaily: a.settings.daily };
  }
  async function claim(store: Store) {
    await store.lockQueue();
    await store.recover();
    await store.expireRuns();
    await store.settle(null);
    const row = (await store.nextRun(concurrency))[0];
    if (!row) return;
    const scope = { projectId: row.project_id, actor: row.actor, slug: row.slug };
    try {
      const cap = await guard(store, scope, row);
      const calls = row.request.feature === "search" ? 0 : (row.request.mode === "fixed" ? 1 : 5) - row.metrics.length;
      if (calls <= 0 && row.request.feature !== "search") throw new Problem(422, "推論枠を使い切りました");
      // 計画・検証の必須枠を差し引き、残りは担当の最大出力で予約する。
      const plan = Number(row.request.mode === "multi");
      const verify = Number(needsVerification(row.request));
      if (calls && calls < plan + verify + 1) throw new Problem(422, "推論の残り枠が不足しています");
      const output = calls
        ? plan * provider.outputLimit("planner") +
          verify * provider.outputLimit("verifier") +
          (calls - plan - verify) * Math.max(provider.outputLimit("writer"), provider.outputLimit("checker"))
        : 0;
      const tokens = Math.min(cap.tpm, calls * (32000 + 1024) + output);
      const [usage] = await store.usage(row.provider, cap.bucket);
      const [count] = await store.projectCount(row.project_id);
      if (
        count.n >= cap.projectDaily ||
        usage.rpm + calls > cap.rpm ||
        usage.tpm + tokens > cap.tpm ||
        usage.daily + calls > cap.daily
      )
        throw new Problem(503, "利用枠の上限");
      await store.reserve(row.id, row.provider, cap.bucket, calls, tokens, row.metrics.length);
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      await store.block(row.id, e.status === 503 ? "Held" : "Failed", e.message);
      return;
    }
    const [run] = await store.claim(row.id, crypto.randomUUID());
    return { run, scope };
  }
  async function work() {
    const job = await transaction(claim);
    if (!job) return;
    const { run, scope } = job;
    const controller = new AbortController();
    const deadline = Date.now() + 120000;
    const timer = setTimeout(() => controller.abort(), 120000);
    const beat = setInterval(
      () =>
        transaction(async (t) => {
          await t.fence(run);
          await t.extend(run.id, run.lease_version);
        }).catch(() => controller.abort()),
      20000,
    );
    let attempts = 0,
      spent = 0,
      estimate = 0;
    try {
      const checked = <T>(fn: (t: Store) => Promise<T>) =>
        transaction(async (t) => {
          await t.fence(run);
          await guard(t, scope, run);
          controller.signal.throwIfAborted();
          return fn(t);
        });
      let sources: Source[] = await checked(async (t) => {
        const adapter = t.documents(scope);
        const list: Source[] = [];
        for (const id of run.request.targetIds) list.push(await adapter.get(id));
        if (run.request.eventRevision && list[0].revision !== run.request.eventRevision)
          throw new Problem(409, "版が更新されました");
        if (run.request.rag || run.request.feature === "search") {
          const matches = await adapter.search(run.request.instruction || list[0]?.title || "");
          list.push(...matches.filter((m) => !list.some((s) => s.id === m.id)).slice(0, 5 - list.length));
        }
        return list;
      });
      if (run.request.mergeId) {
        const merge = await checked(async (t) =>
          (await merges(t, scope.projectId)).find((m) => m.id === run.request.mergeId),
        );
        if (!merge) throw new Problem(404, "対象のPRが見つかりません");
        sources.push(await diff(scope.projectId, merge, controller.signal));
      }
      const result = await analyze(
        run,
        sources,
        provider,
        controller.signal,
        async (role, size, collected) => {
          sources = [...collected];
          estimate = size + provider.outputLimit(role);
          await checked(async (t) => {
            for (const s of sources.filter((d) => d.id !== run.request.mergeId))
              if ((await t.documents(scope).get(s.id)).revision !== s.revision)
                throw new Problem(409, "資料が更新されました");
            const reservation = (await t.reservation(run.id))[0];
            if (!reservation || attempts >= reservation.calls || spent + estimate > reservation.tokens)
              throw new Problem(503, "予約枠が不足しています。資料を絞ってください");
            // 送信前に枠を消費し、応答不明やクラッシュ時も同じ枠を使い回さない。
            await t.beginCall(
              run.id,
              run.lease_version,
              JSON.stringify([
                {
                  role,
                  model: run.model,
                  input: null,
                  output: null,
                  ms: null,
                  version: promptVersion,
                  pending: true,
                  estimate,
                },
              ]),
            );
          });
          attempts++;
        },
        async (metric) => {
          // 通信断でも提供元で処理された可能性がある。使用量不明時は見積もりを精算にも使う。
          const accountedTokens =
            metric.input === null || metric.output === null ? estimate : metric.input + metric.output;
          spent += accountedTokens;
          await transaction(async (t) => {
            await t.fence(run);
            return t.finishCall(run.id, run.lease_version, JSON.stringify([{ ...metric, estimate, accountedTokens }]));
          });
        },
        (q) => checked((t) => t.documents(scope).search(q)),
      );
      if (confidential(JSON.stringify(result))) throw new Problem(422, "機密情報を検出しました");
      await checked(async (t) => {
        for (const s of sources.filter((d) => d.id !== run.request.mergeId))
          if ((await t.documents(scope).get(s.id)).revision !== s.revision)
            throw new Problem(409, "資料が更新されました");
        if (result.patch) {
          const doc = run.request.feature === "change" ? sources[0] : null;
          const [p] = await t.propose(scope.projectId, scope.actor, run.id, doc?.id, doc?.revision ?? 0, result.patch);
          await t.audit(scope, "propose", doc?.id, p.id, doc?.revision, "agent");
        }
        if (Date.now() >= deadline) throw new Problem(422, "時間超過");
        await t.fence(run);
        await t.complete(
          run.id,
          run.lease_version,
          JSON.stringify(sources.map(({ id, title, revision }) => ({ id, title, revision }))),
          result,
        );
        await t.settle(run.id);
      });
    } catch (e) {
      await transaction(async (t) => {
        const timeout = controller.signal.aborted || Date.now() >= deadline;
        const updated = await t.fail(
          run.id,
          run.lease_version,
          !timeout && e instanceof Problem && e.status === 503 ? "Held" : "Failed",
          timeout ? "時間超過" : e instanceof Problem ? e.message : "処理に失敗しました",
        );
        if (updated.length) await t.settle(run.id);
      });
    } finally {
      clearTimeout(timer);
      clearInterval(beat);
    }
  }

  return { guard, work };
}
