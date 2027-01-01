"use client";
import { useCallback, useEffect, useState } from "react";
import type { Endpoint, Settings, Feature, Run, Answer, Proposal, Source } from "@/server/domain/ai-agents/types";

const names = {
  summary: "要約・質問",
  compare: "整合性確認",
  change: "変更提案",
  create: "新規文書案",
  search: "文書検索",
};
type Data = {
  cap: {
    documents: Source[];
    edit: boolean;
    manage: boolean;
    features: Feature[];
    endpoints: Endpoint[];
    settings: Settings;
    merges: { id: string; name: string; number: number; sha: string }[];
    grants: { id: string; client: string; writable: boolean; expires: string }[];
  };
  runs: (Run & { result: Answer | null; reason: string; created_at: string })[];
  proposals: (Proposal & { changed: boolean })[];
  operations: {
    id: string;
    action: string;
    actor: string;
    origin: string;
    created_at: string;
    revision: number;
    target: string;
  }[];
};
const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4";
const field = "rounded-lg border border-slate-300 bg-white p-2 text-sm max-w-full";
const button =
  "rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50";
const label = (e: Endpoint) => e.provider + " / " + e.model;
const endpointValue = (e?: Endpoint) => (e ? JSON.stringify({ provider: e.provider, model: e.model }) : "");
const pending = (r: Run) => ["Running", "Queued"].includes(r.status);
async function request(url: string, body?: unknown) {
  const res = await fetch(
    url,
    url.includes("/mcp-grants/")
      ? { method: "DELETE" }
      : body === undefined
        ? { cache: "no-store" }
        : {
            method: url.endsWith("/settings") ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "取得できません");
  return data;
}
export function AgentPanel({ base }: { base: string }) {
  const [data, set] = useState<Data>();
  const [feature, select] = useState<Feature>("summary");
  const [ids, choose] = useState<string[]>([]);
  const [rag, toggle] = useState(false);
  const [busy, lock] = useState(false);
  const [error, report] = useState("");
  const [view, show] = useState("依頼");
  const refresh = useCallback(async () => {
    const [cap, runs, proposals, operations] = await Promise.all(
      ["capabilities", "runs", "proposals", "operations"].map((p) => request(base + "/" + p)),
    );
    set({ cap, runs, proposals, operations });
  }, [base]);
  useEffect(() => {
    const timer = setTimeout(() => refresh().catch((e) => report(e.message)), 0);
    return () => clearTimeout(timer);
  }, [refresh]);
  const running = data?.runs
    .filter(pending)
    .map((r) => r.id)
    .join(",");
  useEffect(() => {
    if (!running || busy) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const [runs, proposals] = await Promise.all(["runs", "proposals"].map((path) => request(base + "/" + path)));
        if (stopped) return;
        const completed = running.split(",").some((id) => !runs.some((r: Run) => r.id === id && pending(r)));
        if (completed) {
          const [cap, operations] = await Promise.all(
            ["capabilities", "operations"].map((path) => request(base + "/" + path)),
          );
          if (!stopped) set({ runs, proposals, cap, operations });
        } else set((prev) => prev && { ...prev, runs, proposals });
      } catch (e) {
        if (!stopped) report(e instanceof Error ? e.message : "通信に失敗しました");
      } finally {
        if (!stopped) timer = setTimeout(poll, 2500);
      }
    };
    timer = setTimeout(poll, 2500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [base, running, busy]);
  async function send(path: string, body: unknown) {
    lock(true);
    report("");
    try {
      await request(base + "/" + path, body);
      await refresh();
    } catch (e) {
      report(e instanceof Error ? e.message : "通信に失敗しました");
    } finally {
      lock(false);
    }
  }
  if (!data) return <p role="status">{error || "読み込み中…"}</p>;
  const { cap, runs, operations, proposals } = data;
  const { settings, endpoints } = cap;
  const selected = settings.overrides[feature] ?? settings.default;
  const options = endpoints.map((e) => (
    <option key={label(e)} value={endpointValue(e)}>
      {label(e)}
    </option>
  ));
  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">AIエージェント</h2>
        <div className="flex gap-1 rounded-xl bg-slate-200/60 p-1">
          {["依頼", "操作履歴", "MCP", ...(cap.manage ? ["設定"] : [])].map((v) => (
            <button
              className="rounded-lg px-3 py-2 aria-pressed:bg-white aria-pressed:text-violet-700"
              aria-pressed={v === view}
              key={v}
              onClick={() => show(v)}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}
      {view === "依頼" && (
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <form
            className={card}
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              void send("runs", {
                feature,
                targetIds: feature === "search" ? [] : ids,
                instruction: form.get("instruction"),
                mode: form.get("mode"),
                shared: form.has("shared"),
                mergeId: form.get("mergeId") || undefined,
                rag: feature !== "search" && rag,
                key: crypto.randomUUID(),
              });
            }}
          >
            <h3 className="font-semibold">文書について依頼する</h3>
            <select
              aria-label="依頼内容"
              className={field + " w-full"}
              value={feature}
              onChange={(e) => select(e.target.value as Feature)}
            >
              {cap.features.map((f) => (
                <option key={f} value={f}>
                  {names[f]}
                </option>
              ))}
            </select>
            {feature !== "search" && (
              <fieldset className="space-y-2">
                <legend className="font-medium">資料（最大5件）</legend>
                {feature === "change" && <p>最初に選択した文書が変更対象です。</p>}
                <div className="max-h-56 overflow-auto">
                  {cap.documents.map((d) => (
                    <label key={d.id} className="flex gap-2 break-all py-1">
                      <input
                        type="checkbox"
                        checked={ids.includes(d.id)}
                        disabled={ids.length >= 5 && !ids.includes(d.id)}
                        onChange={(e) => choose(e.target.checked ? [...ids, d.id] : ids.filter((x) => x !== d.id))}
                      />
                      {ids[0] === d.id && feature === "change" ? "対象 · " : ""}
                      {d.title} <small>v{d.revision}</small>
                    </label>
                  ))}
                  {!cap.documents.length && <p>先に文書を作成してください。</p>}
                </div>
                <label className="block">
                  <input type="checkbox" checked={rag} onChange={(e) => toggle(e.target.checked)} />{" "}
                  プロジェクト内の関連文書も検索
                </label>
              </fieldset>
            )}
            <textarea
              name="instruction"
              className={field + " w-full"}
              rows={4}
              maxLength={2000}
              required={["change", "create"].includes(feature)}
              placeholder={
                feature === "search" ? "タイトル・本文のキーワード" : "例：決定事項と未解決の課題をまとめてください"
              }
              aria-label="指示"
            />
            {feature === "change" && cap.merges.length > 0 && (
              <label className="block">
                GitHub の差分も分析・送信する
                <select className={field} name="mergeId">
                  <option value="">差分なし</option>
                  {cap.merges.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} #{m.number} · {m.sha.slice(0, 7)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {cap.edit && (
              <label className="block">
                <input name="shared" type="checkbox" /> 実行をプロジェクトで共有する（提案は常に共有）
              </label>
            )}
            <select name="mode" className={field} aria-label="実行方式" hidden={feature === "search"}>
              <option value="single">単一担当</option>
              <option value="multi">計画＋複数担当</option>
              {!["change", "create"].includes(feature) && <option value="fixed">固定プロンプト</option>}
            </select>
            <p className="rounded-lg bg-violet-50 p-3 text-violet-900">
              {feature === "search"
                ? "プロジェクト内検索のみ"
                : selected.provider === "mock"
                  ? "モック · 外部送信なし。変更案では指示文を末尾に追記します。"
                  : label(selected) + " に指示と選択文書" + (rag ? "・検索結果" : "") + "の内容を送信します。"}
            </p>
            <button className={button + " w-full"} disabled={busy || (feature !== "search" && !ids.length)}>
              実行する
            </button>
          </form>
          <section className="min-w-0 space-y-4">
            <h3 className="font-semibold">実行履歴と提案</h3>
            {!runs.length && (
              <div className={card}>
                実行すると、回答と参照資料がここに表示されます。文書への反映には承認が必要です。
              </div>
            )}
            {runs.map((r) => {
              const p = proposals.find((p) => p.run_id === r.id);
              return (
                <article key={r.id} className={card + " break-words"}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <b>{names[r.request.feature]}</b>
                    <span className="text-violet-700">
                      {r.status} {p?.status === "Pending" ? "・承認待ち" : p?.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {new Date(r.created_at).toLocaleString()} · {label(r)} · {r.metrics.length} 回
                  </p>
                  <p>
                    {r.request.eventRevision
                      ? "版記録時の自動分析 · v" + r.request.eventRevision
                      : r.request.instruction}
                  </p>
                  {r.metrics.length > 0 && (
                    <details>
                      <summary>実行の詳細</summary>
                      {r.metrics.map((m, i) => (
                        <p key={i}>
                          {m.role} · {m.model} · {m.error && "失敗 · "}
                          {m.ms != null
                            ? `${m.ms} ms`
                            : m.pending && r.status === "Running" && i === r.metrics.length - 1
                              ? "実行中"
                              : "所要時間不明"}
                          {" · "}入力 {m.input ?? "不明"} / 出力 {m.output ?? "不明"}
                          {m.accountedTokens != null &&
                            (m.input == null || m.output == null) &&
                            `（見積もり ${m.accountedTokens} トークン）`}
                        </p>
                      ))}
                    </details>
                  )}
                  {r.reason && <p role="status">{r.reason}</p>}
                  {r.result && (
                    <div className="whitespace-pre-wrap">
                      {r.result.answer}
                      {r.result.citations.map((c, i) => {
                        const s = r.sources.find((s) => s.id === c.id);
                        return (
                          <blockquote className="mt-3 border-l-2 border-violet-300 pl-3 text-slate-600" key={i}>
                            {s?.title} v{s?.revision}「{c.quote}」
                          </blockquote>
                        );
                      })}
                    </div>
                  )}
                  {cap.edit && p?.status === "Pending" && (
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const form = new FormData(e.currentTarget);
                        void send("proposals/" + p.id + "/decision", {
                          action: "approve",
                          revision: p.revision,
                          after: form.get("after"),
                          acceptChanged: form.has("accept"),
                        });
                      }}
                    >
                      <b>{p.document_id ? "変更前 · v" + p.revision : "新規文書 · " + p.patch.title}</b>
                      {p.patch.before && (
                        <pre className="max-h-52 overflow-auto whitespace-pre-wrap bg-red-50 p-3">{p.patch.before}</pre>
                      )}
                      <label className="block">
                        変更後（編集可）
                        <textarea
                          required
                          className={field + " w-full bg-emerald-50"}
                          name="after"
                          rows={6}
                          defaultValue={p.patch.after}
                        />
                      </label>
                      {p.changed && (
                        <label className="block">
                          <input required type="checkbox" name="accept" /> 参照資料の更新を確認しました
                        </label>
                      )}
                      <button disabled={busy} className={button}>
                        承認して反映
                      </button>{" "}
                      <button
                        type="button"
                        disabled={busy}
                        className={field}
                        onClick={() =>
                          send("proposals/" + p.id + "/decision", { action: "reject", revision: p.revision })
                        }
                      >
                        却下
                      </button>
                      {r.mine && String(r.provider) !== "mcp" && (
                        <button
                          type="button"
                          className={field}
                          disabled={busy}
                          onClick={() => {
                            const instruction = prompt(
                              "元の提案を失効し、現在の設定で再生成します。",
                              r.request.instruction,
                            );
                            if (instruction !== null)
                              void send("proposals/" + p.id + "/regenerate", { instruction, key: crypto.randomUUID() });
                          }}
                        >
                          再生成
                        </button>
                      )}
                    </form>
                  )}
                  {cap.edit && p?.status === "Applied" && p.document_id && p.revision > 0 && (
                    <button
                      className={field}
                      disabled={busy}
                      onClick={() =>
                        confirm("変更前の内容を新しい版として復元しますか？") &&
                        send("changes/" + p.id + "/undo", { revision: p.revision + 1 })
                      }
                    >
                      変更を取り消す
                    </button>
                  )}
                  {r.mine &&
                    r.status === "Held" &&
                    endpoints.map((e) => (
                      <button
                        className={field}
                        disabled={busy}
                        key={label(e)}
                        onClick={() => send("runs/" + r.id + "/retry", { key: crypto.randomUUID(), endpoint: e })}
                      >
                        {label(e)} で再実行
                      </button>
                    ))}
                  {r.mine && (pending(r) || r.status === "Held") && (
                    <button disabled={busy} className={field} onClick={() => send("runs/" + r.id + "/cancel", {})}>
                      中断
                    </button>
                  )}
                </article>
              );
            })}
          </section>
        </div>
      )}
      {view === "MCP" && (
        <section className={card}>
          <h3 className="font-semibold">外部AIの接続</h3>
          <p>
            接続先は <code>/api/mcp</code> です。OAuth で許可した接続は1時間有効です。
          </p>
          {!cap.grants.length && <p>有効な接続はありません。</p>}
          {cap.grants.map((g) => (
            <div key={g.id}>
              {g.client} · {g.writable ? "閲覧・提案" : "閲覧"} · {new Date(g.expires).toLocaleString()} まで{" "}
              <button className={field} disabled={busy} onClick={() => send("mcp-grants/" + g.id, {})}>
                解除
              </button>
            </div>
          ))}
        </section>
      )}
      {view === "操作履歴" && (
        <section className={card}>
          {!operations.length && "履歴はありません"}
          {operations.map((o) => (
            <p key={o.id} className="break-all">
              {new Date(o.created_at).toLocaleString()} · {o.actor} · {o.origin} · {o.action} {o.target}{" "}
              {o.revision && "v" + o.revision}
            </p>
          ))}
        </section>
      )}
      {view === "設定" && cap.manage && (
        <form
          className={card}
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const overrides = Object.fromEntries(
              cap.features.filter((f) => form.get(f)).map((f) => [f, JSON.parse(String(form.get(f)))]),
            );
            void send("settings", {
              default: JSON.parse(String(form.get("default"))),
              daily: Number(form.get("daily")),
              consents: form.getAll("consent"),
              codeConsents: form.getAll("code"),
              onVersion: form.has("onVersion"),
              overrides,
            });
          }}
        >
          <h3 className="font-semibold">プロジェクトのAI設定</h3>
          <label className="block">
            既定の接続先{" "}
            <select name="default" className={field} defaultValue={endpointValue(settings.default)}>
              {options}
            </select>
          </label>
          {cap.features
            .filter((f) => f !== "search")
            .map((f) => (
              <label key={f} className="block">
                {names[f]}{" "}
                <select className={field} name={f} defaultValue={endpointValue(settings.overrides[f])}>
                  <option value="">既定を使用</option>
                  {options}
                </select>
              </label>
            ))}
          {["gemini", "groq"].map((p) => (
            <label className="block" key={p}>
              <input type="checkbox" name="consent" value={p} defaultChecked={settings.consents.includes(p)} /> {p}{" "}
              への文書・指示の送信に同意する {endpoints.some((e) => e.provider === p) ? "" : "（サーバー未設定）"}
            </label>
          ))}
          {["gemini", "groq"].map((p) => (
            <label key={p} className="block">
              <input type="checkbox" name="code" value={p} defaultChecked={settings.codeConsents?.includes(p)} /> {p}{" "}
              へのGitHub差分の送信に同意する
            </label>
          ))}
          <label className="block">
            <input type="checkbox" name="onVersion" defaultChecked={settings.onVersion} />{" "}
            文書の版を記録したときに関連文書を検索し、整合性を自動確認する
          </label>
          <label className="block">
            24時間の上限{" "}
            <input className={field} type="number" min="1" max="500" name="daily" defaultValue={settings.daily} />
          </label>
          <button className={button} disabled={busy}>
            設定を保存
          </button>
        </form>
      )}
    </div>
  );
}
