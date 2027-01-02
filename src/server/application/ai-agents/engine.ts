import { setTimeout as delay } from "node:timers/promises";
import {
  Problem,
  TransportFailure,
  InvalidOutput,
  promptVersion,
  grounded,
  confidential,
  replace,
  type AiProvider,
  type Answer,
  type Run,
  type Role,
  type Job,
  type Source,
  type Metric,
} from "../../domain/ai-agents/types";

export function needsVerification(job: Job) {
  return (
    job.mode === "multi" ||
    job.feature === "change" ||
    job.feature === "create" ||
    (job.feature === "compare" && job.mode !== "fixed")
  );
}

export async function analyze(
  run: Run,
  initial: readonly Source[],
  provider: AiProvider,
  signal: AbortSignal,
  reserve: (role: Role, tokens: number, sources: readonly Source[]) => Promise<void>,
  record: (metric: Metric) => Promise<void>,
  extra: (query: string) => Promise<Source[]>,
) {
  const sources = [...initial];
  const job = run.request;
  if (job.feature === "search")
    return {
      answer: sources.map((s) => s.title).join("\n") || "該当なし",
      citations: [],
      patch: null,
      insufficient: false,
    };
  const write = ["change", "create"].includes(job.feature);
  const multi = job.mode === "multi";
  const verify = needsVerification(job);
  if (job.mode === "fixed" && write) throw new Problem(422, "変更には検証が必要です");
  let calls = run.metrics?.length ?? 0,
    formatRetries = 0,
    networkRetries = 0,
    additional = 0;
  const max = job.mode === "fixed" ? 1 : 5;
  const ask = async (role: Role, reserved: number, previous?: Answer, allowPatch = false) => {
    signal.throwIfAborted();
    const data = JSON.stringify({
      feature: job.feature,
      instruction: job.instruction,
      sources: role === "planner" ? sources.map((s) => s.id) : sources,
      previous,
    });
    if (confidential(data)) throw new Problem(422, "機密情報の可能性があるため停止しました");
    const bytes = Buffer.byteLength(data);
    if (bytes > 96000) throw new Problem(422, "入力が大きすぎます。資料を絞ってください");
    // 日本語は概ね1文字1トークン、ASCIIは安全側に1文字1トークンで概算。
    const tokens = Math.max(data.length, Math.ceil(bytes / 3));
    if (tokens > 32000) throw new Problem(422, "入力が大きすぎます。資料を絞ってください");
    while (true) {
      signal.throwIfAborted();
      if (calls + reserved >= max) throw new Problem(422, "推論の残り枠が不足しています");
      await reserve(role, tokens + 1024, sources);
      calls++;
      const started = performance.now();
      let response;
      try {
        response = await provider.generate(run, role, data, signal, allowPatch);
      } catch (e) {
        // 次の予約が末尾に追加される前に、失敗した試行も確定する。
        const measured = e instanceof InvalidOutput ? e.metric : undefined;
        await record({
          role,
          model: run.model,
          version: promptVersion,
          ms: Math.round(performance.now() - started),
          input: null,
          output: null,
          ...measured,
          error: signal.aborted
            ? "aborted"
            : e instanceof TransportFailure
              ? "transport"
              : e instanceof InvalidOutput
                ? "invalid_output"
                : "provider",
        });
        signal.throwIfAborted();
        if (calls + reserved >= max) throw e;
        if (e instanceof InvalidOutput && formatRetries < 1) {
          formatRetries++;
          continue;
        }
        if (!(e instanceof TransportFailure) || networkRetries >= 3) throw e;
        await delay(200 * 2 ** networkRetries++, undefined, { signal });
        continue;
      }
      await record(response.metric);
      signal.throwIfAborted();
      return response.output;
    }
  };
  const last = job.feature === "compare" ? "checker" : "writer";
  let steps: ("writer" | "checker")[] = [last];
  if (multi) {
    const plan = await ask("planner", 2);
    if (!("steps" in plan) || !plan.steps.length || plan.steps.length > 3 || plan.steps.at(-1) !== last)
      throw new Problem(422, "計画が不正です");
    const capacity = max - calls - Number(verify);
    if (capacity < 1) throw new Problem(422, "検証枠が不足しています");
    steps = plan.steps.slice(-capacity);
  }
  let answer: Answer | undefined;
  const hold = {
    answer: "判断保留。根拠となる文書を追加してください。",
    citations: [],
    insufficient: true,
    patch: null,
  };
  for (const [index, role] of steps.entries()) {
    while (true) {
      const result = await ask(
        role,
        steps.length - index - 1 + Number(verify),
        answer,
        write && role === "writer" && index === steps.length - 1,
      );
      if (!("citations" in result) || (result.patch && (role !== "writer" || !write || index !== steps.length - 1)))
        throw new Problem(422, "許可されていない出力です");
      if (grounded(result, sources, role === "checker")) {
        answer = result;
        break;
      }
      if (!job.rag || additional >= 2 || calls + steps.length - index + Number(verify) > max) return hold;
      const query = additional++ === 0 ? sources[0]?.title : sources[0]?.body.split("\n", 1)[0].slice(0, 80);
      if (!query) return hold;
      const more = (await extra(query)).filter((s) => !sources.some((x) => x.id === s.id));
      if (!more.length) return hold;
      sources.push(...more.slice(0, 1));
    }
  }
  if (!answer) return hold;
  if (write) {
    if (!answer.patch?.after.trim()) throw new Problem(422, "提案がありません");
    if (job.feature === "change") {
      if (!answer.citations.some((c) => c.id === sources[0].id)) return hold;
      if (job.mergeId && !answer.citations.some((c) => c.id === job.mergeId)) return hold;
      replace(sources[0].body, answer.patch);
    } else if (!answer.patch.title.trim() || answer.patch.before) throw new Problem(422, "作成案が不正です");
  }
  if (verify) {
    const verdict = await ask("verifier", 0, answer);
    if (!("supported" in verdict) || !verdict.supported) return hold;
  }
  return answer;
}
