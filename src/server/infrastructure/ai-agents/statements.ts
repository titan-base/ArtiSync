import type { Store } from "../../domain/ai-agents/ports";
type Statements = Omit<Store, "access" | "documents" | "audit" | "fence" | "settle">;
export function statements(
  query: <T extends Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T[]>,
): Statements {
  return {
    enqueue: (...args) =>
      query(
        `insert into ai_runs(project_id,actor,request_key,request,provider,model,parent_run_id) values($1,$2,$3,$4,$5,$6,$7)
 on conflict(project_id,actor,request_key) do update set request_key=excluded.request_key
 where ai_runs.request=excluded.request and ai_runs.parent_run_id is not distinct from excluded.parent_run_id returning *`,
        ...args,
      ),
    grants: (...args) =>
      query(
        `select id,client,writable,expires from ai_mcp_grants where project_id=$1 and actor=$2 and expires>now() and token is not null`,
        ...args,
      ),
    documentList: (...args) =>
      query(
        `select id,title,revision from documents where project_id=$1 and deleted_at is null order by title`,
        ...args,
      ),
    revoke: (...args) =>
      query(`delete from ai_mcp_grants where project_id=$1 and actor=$2 and id=$3 returning id`, ...args),
    saveSettings: (...args) =>
      query(
        `insert into ai_settings(project_id,updated_by,settings) values($1,$2,$3) on conflict(project_id) do update set settings=excluded.settings,updated_by=excluded.updated_by,updated_at=now()`,
        ...args,
      ),
    cancelOlder: (...args) =>
      query(
        `update ai_runs set status='Cancelled' where project_id=$1 and status='Queued' and request ? 'eventRevision' and request->'targetIds'->>0=$2`,
        ...args,
      ),
    lockRegeneration: (...args) =>
      query(
        `select r.* from ai_proposals p join ai_runs r on p.run_id=r.id
       where p.project_id=$1 and p.actor=$2 and p.id=$3 and p.status='Pending' and r.provider<>'mcp' for update of p`,
        ...args,
      ),
    expireProposal: (...args) => query(`update ai_proposals set status='Expired' where id=$1`, ...args),
    visibleRuns: (...args) =>
      query(
        `select r.*, (r.actor=$2) as mine from ai_runs r where r.project_id=$1
 and (r.actor=$2 or r.request->>'shared'='true' or r.request ? 'eventRevision' or exists(select 1 from ai_proposals p where p.run_id=r.id and p.project_id=$1))
 and ($3::uuid is null or r.id=$3) order by r.created_at desc limit 50`,
        ...args,
      ),
    cancel: (...args) =>
      query(
        `update ai_runs set status='Cancelled',lease_version=lease_version+1 where project_id=$1 and actor=$2 and id=$3 and status in ('Queued','Running','Held') returning id,status`,
        ...args,
      ),
    lockRun: (...args) => query(`select * from ai_runs where project_id=$1 and actor=$2 and id=$3 for update`, ...args),
    requeue: (...args) =>
      query(`update ai_runs set status='Queued',reason=null where id=$1 returning id,status`, ...args),
    supersede: (...args) => query(`update ai_runs set status='Superseded' where id=$1`, ...args),
    proposals: (...args) =>
      query(
        `select p.*,exists(select 1 from ai_runs r cross join lateral jsonb_array_elements(r.sources) x left join documents d on d.id=(x->>'id')::uuid and d.project_id=r.project_id and d.deleted_at is null where r.id=p.run_id and x->>'id' is distinct from r.request->>'mergeId' and d.revision is distinct from (x->>'revision')::int) changed from ai_proposals p where p.project_id=$1 order by p.created_at desc limit 50`,
        ...args,
      ),
    operations: (...args) =>
      query(
        `select * from ai_operations where project_id=$1 and (actor=$2 or $3) and created_at>now()-interval '180 days' order by created_at desc limit 100`,
        ...args,
      ),
    lockProposal: (...args) => query(`select * from ai_proposals where project_id=$1 and id=$2 for update`, ...args),
    targetExists: (...args) =>
      query(`select id from documents where id=$1 and project_id=$2 and deleted_at is null`, ...args),
    referencesChanged: (...args) =>
      query(
        `select 1 from ai_runs r cross join lateral jsonb_array_elements(r.sources) x
 left join documents d on d.id=(x->>'id')::uuid and d.project_id=r.project_id and d.deleted_at is null
 where r.id=$1 and x->>'id' is distinct from r.request->>'mergeId' and d.revision is distinct from (x->>'revision')::int`,
        ...args,
      ),
    updateProposal: (...args) =>
      query(`update ai_proposals set status=$2,patch=$3,document_id=$4 where id=$1`, ...args),
    lockQueue: () => query(`select pg_advisory_xact_lock(735293)`),
    recover: () =>
      query(
        `update ai_runs set status='Held',reason='リース失効',lease_version=lease_version+1 where status='Running' and expires<=now()`,
      ),
    expireRuns: () =>
      query(`update ai_runs set status='Expired' where status='Held' and created_at<now()-interval '7 days'`),
    nextRun: (...args) =>
      query(
        `select r.*,o.slug from ai_runs r join projects p on r.project_id=p.id join organization o on o.id=p.workspace_id
 where r.status='Queued' and (select count(*) from ai_runs where status='Running')<$1
 and (select count(*) from ai_runs where status='Running' and project_id=r.project_id)<2
 order by r.created_at limit 1 for update of r skip locked`,
        ...args,
      ),
    usage: (...args) =>
      query(
        `select
 coalesce(sum(calls) filter(where active or created_at>now()-interval '1 minute'),0)::int rpm,
 coalesce(sum(tokens) filter(where active or created_at>now()-interval '1 minute'),0)::int tpm,
 coalesce(sum(calls),0)::int daily from ai_budget_reservations where provider=$1 and bucket=$2 and (active or created_at>now()-interval '24 hours')`,
        ...args,
      ),
    projectCount: (...args) =>
      query(
        `select count(*)::int n from ai_budget_reservations b join ai_runs r on r.id=b.run_id where r.project_id=$1 and b.created_at>now()-interval '24 hours'`,
        ...args,
      ),
    reserve: (...args) =>
      query(
        `insert into ai_budget_reservations(run_id,provider,bucket,calls,tokens,metric_start) values($1,$2,$3,$4,$5,$6)`,
        ...args,
      ),
    block: (...args) => query(`update ai_runs set status=$2,reason=$3 where id=$1`, ...args),
    claim: (...args) =>
      query(
        `update ai_runs set status='Running',lease_owner=$2,lease_version=lease_version+1,expires=now()+interval '60 seconds' where id=$1 returning *`,
        ...args,
      ),
    extend: (...args) =>
      query(`update ai_runs set expires=now()+interval '60 seconds' where id=$1 and lease_version=$2`, ...args),
    reservation: (...args) =>
      query(`select calls,tokens from ai_budget_reservations where active and run_id=$1`, ...args),
    beginCall: (...args) =>
      query(`update ai_runs set metrics=metrics||$3::jsonb where id=$1 and lease_version=$2`, ...args),
    finishCall: (...args) =>
      query(`update ai_runs set metrics=(metrics - -1)||$3::jsonb where id=$1 and lease_version=$2`, ...args),
    propose: (...args) =>
      query(
        `insert into ai_proposals(project_id,actor,run_id,document_id,revision,patch) values($1,$2,$3,$4,$5,$6) returning id`,
        ...args,
      ),
    complete: (...args) =>
      query(`update ai_runs set status='Completed',sources=$3,result=$4 where id=$1 and lease_version=$2`, ...args),
    fail: (...args) =>
      query(
        `update ai_runs set status=$3,reason=$4 where id=$1 and lease_version=$2 and status='Running' and expires>now() returning id`,
        ...args,
      ),
    purgeChallenges: () => query(`delete from ai_mcp_challenges where expires<=now()`),
    saveChallenge: (...args) =>
      query(`insert into ai_mcp_challenges(digest,expires) values($1,now()+interval '5 minutes')`, ...args),
    consumeChallenge: (...args) =>
      query(`delete from ai_mcp_challenges where digest=$1 and expires>now() returning digest`, ...args),
    projects: (...args) =>
      query(
        `select p.id,p.name,o.slug from projects p join organization o on o.id=p.workspace_id join member m on o.id=m.organization_id where m.user_id=$1 and (o.kind='team' or o.personal_owner_id=$1)`,
        ...args,
      ),
    authorize: (...args) =>
      query(
        `insert into ai_mcp_grants(project_id,actor,client,redirect,writable,challenge,code,expires) values($1,$2,$3,$4,$5,$6,$7,now()+interval '5 minutes')`,
        ...args,
      ),
    exchange: (...args) =>
      query(
        `update ai_mcp_grants set code=null,token=$1,expires=now()+interval '1 hour' where code=$2 and challenge=$3 and client=$4 and redirect=$5 and expires>now() returning writable`,
        ...args,
      ),
    resolveGrant: (...args) =>
      query(
        `select g.project_id as "projectId",g.actor,g.writable,o.slug,p.name from ai_mcp_grants g join projects p on g.project_id=p.id join organization o on p.workspace_id=o.id where g.token=$1 and g.expires>now() and g.client=$2 and g.redirect=$3 for share of g`,
        ...args,
      ),
    lockKey: (...args) => query(`select pg_advisory_xact_lock(hashtext($1))`, ...args),
    findRequest: (...args) =>
      query(
        `select p.id,r.request=$4::jsonb as matches from ai_runs r join ai_proposals p on p.run_id=r.id where r.project_id=$1 and r.actor=$2 and r.request_key=$3`,
        ...args,
      ),
    externalRun: (...args) =>
      query(
        `insert into ai_runs(project_id,actor,request_key,request,provider,model,status,sources,result) values($1,$2,$3,$4,'mcp','external','Completed',$5,$6) returning id`,
        ...args,
      ),
    registerMerge: (...args) =>
      query(
        `insert into ai_merges(project_id,repository,number,sha,delivery) values($1,$2,$3,$4,$5) on conflict do nothing returning id`,
        ...args,
      ),
    mergeList: (...args) =>
      query(
        `select id,repository,number,sha from ai_merges where project_id=$1 order by created_at desc limit 50`,
        ...args,
      ),
  };
}
