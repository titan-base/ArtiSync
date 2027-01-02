import { statements } from "./statements";
import { db } from "@/db";
import {
  Problem,
  requireValue,
  replace,
  type TargetAdapter,
  type Scope,
  type Source,
  type Access,
  type Run,
  type Settings,
} from "../../domain/ai-agents/types";
import { maxDocumentBytes } from "../../domain/documents/documents";
import { mock } from "./providers";
import type { PoolClient, QueryResultRow } from "pg";

export async function transaction<T>(fn: (store: ReturnType<typeof repository>) => Promise<T>) {
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(repository(client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export function repository(client: PoolClient) {
  async function query<T extends QueryResultRow = Record<string, unknown>>(sql: string, ...values: unknown[]) {
    return (await client.query<T>(sql, values)).rows;
  }
  async function access({ actor, projectId, slug }: Scope): Promise<Access> {
    const m = requireValue(
      (
        await query<{ role: string; kind: string }>(
          `select m.role,o.kind from projects p join organization o on o.id=p.workspace_id
 join member m on m.organization_id=o.id where p.id=$1 and m.user_id=$2 and o.slug=$3
 and (o.kind='team' or o.personal_owner_id=$2) and exists(select 1 from passkey where user_id=$2)`,
          projectId,
          actor,
          slug,
        )
      )[0],
    );
    const settings = (
      await query<{ settings: Settings }>("select settings from ai_settings where project_id=$1", projectId)
    )[0]?.settings ?? { default: mock, overrides: {}, consents: [], daily: 50 };
    return {
      edit: m.role !== "observer",
      manage: m.kind === "personal" || ["owner", "admin"].includes(m.role),
      settings,
    };
  }
  function documents({ projectId, actor }: Scope): TargetAdapter {
    async function get(id: string) {
      return requireValue(
        (
          await query<Source>(
            "select id,title,revision,body from documents where project_id=$1 and id=$2 and deleted_at is null",
            projectId,
            id,
          )
        )[0],
      );
    }
    return {
      targetType: "document",
      capabilities: ["search", "read", "create", "proposeUpdate", "applyProposal", "undo"],
      get,
      search: (q) =>
        query<Source>(
          `select id,title,revision,body from documents where project_id=$1 and deleted_at is null
 and (strpos(lower(title),lower($2))>0 or strpos(lower(body),lower($2))>0)
 order by (strpos(lower(title),lower($2))>0) desc,title,id limit 5`,
          projectId,
          q,
        ),
      async apply(id, revision, patch, undo) {
        let current: Source;
        if (!id) {
          await query("select pg_advisory_xact_lock(hashtext($1))", projectId + patch.title);
          if (undo || revision !== 0 || !patch.title.trim()) throw new Problem(422, "作成案が不正です");
          if (
            (
              await query(
                "select id from documents where project_id=$1 and deleted_at is null and title=$2",
                projectId,
                patch.title,
              )
            ).length
          )
            throw new Problem(409, "同名の文書があります");
          current = requireValue(
            (
              await query<Source>(
                `insert into documents(project_id,workspace_id,title,body,updated_by)
 select id,workspace_id,$2,$3,$4 from projects where id=$1 returning id,revision,title,body`,
                projectId,
                patch.title,
                patch.after,
                actor,
              )
            )[0],
          );
        } else {
          const doc = requireValue(
            (
              await query<Source>(
                "select id,title,revision,body from documents where project_id=$1 and id=$2 and deleted_at is null for update",
                projectId,
                id,
              )
            )[0],
          );
          if (doc.revision !== revision) throw new Problem(409, "文書が更新されました。再分析してください");
          const body = undo
            ? requireValue(
                (
                  await query<{ body: string }>(
                    "select body from document_versions where document_id=$1 and revision=$2",
                    id,
                    revision - 1,
                  )
                )[0],
              ).body
            : replace(doc.body, patch);
          await query(
            `insert into document_versions(document_id,revision,title,body,edited_by)
 select id,revision,title,body,updated_by from documents where id=$1 on conflict do nothing`,
            id,
          );
          await query("update documents set revision=revision+1,body=$2,updated_by=$3 where id=$1", id, body, actor);
          current = { ...doc, body, revision: revision + 1 };
        }
        if (Buffer.byteLength(current.body) > maxDocumentBytes) throw new Problem(422, "文書が長すぎます");
        await query(
          "insert into document_versions(document_id,revision,title,body,edited_by,message,restored_from_revision) values($1,$2,$3,$4,$5,$6,$7)",
          current.id,
          current.revision,
          current.title,
          current.body,
          actor,
          undo ? "AI変更の取り消し" : "AI提案の承認",
          undo ? revision - 1 : null,
        );
        return { id: current.id, revision: current.revision };
      },
    };
  }
  async function audit(
    s: Scope,
    action: string,
    target?: string,
    proposal?: string,
    revision?: number,
    origin = "web",
  ) {
    await query(
      "insert into ai_operations(project_id,actor,origin,action,target,proposal,revision) values($1,$2,$3,$4,$5,$6,$7)",
      s.projectId,
      s.actor,
      origin,
      action,
      target,
      proposal,
      revision,
    );
  }
  async function fence(run: Run) {
    if (
      !(
        await query(
          "select id from ai_runs where id=$1 and lease_version=$2 and status='Running' and expires>clock_timestamp() for update",
          run.id,
          run.lease_version,
        )
      ).length
    )
      throw new Problem(409, "リース失効");
  }
  // 予約開始時点より後の推論だけを集計する。使用量が不明な送信は見積もりを維持する。
  async function settle(id: string | null) {
    await query(
      `with usage as (
      select b.id,count(m.item)::int as calls,
        coalesce(sum(coalesce((m.item->>'accountedTokens')::int,
          (m.item->>'input')::int+(m.item->>'output')::int,(m.item->>'estimate')::int)),0)::int as tokens
      from ai_budget_reservations b join ai_runs r on r.id=b.run_id
      left join lateral jsonb_array_elements(r.metrics) with ordinality as m(item,n) on m.n>b.metric_start
      where b.active and r.status<>'Running' and ($1::uuid is null or r.id=$1)
      group by b.id
    ) update ai_budget_reservations b set active=false,calls=u.calls,tokens=u.tokens from usage u where b.id=u.id and b.active`,
      id,
    );
  }
  return { access, documents, audit, settle, fence, ...statements(query) };
}
