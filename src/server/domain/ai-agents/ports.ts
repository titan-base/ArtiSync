import type { Scope, Access, Run, Proposal, Source, TargetAdapter, Endpoint, AiProvider, Limits } from "./types";
export type Grant = Scope & { writable: boolean; name: string };
export interface Store {
  access(s: Scope): Promise<Access>;
  documents(s: Scope): TargetAdapter;
  audit(
    s: Scope,
    action: string,
    target?: string,
    proposal?: string,
    revision?: number,
    origin?: string,
  ): Promise<void>;
  fence(run: Run): Promise<void>;
  settle(runId: string | null): Promise<void>;
  enqueue(
    projectId: string,
    actor: string,
    key: string,
    request: object,
    provider: string | null | undefined,
    model: string | null | undefined,
    parent: string | null | undefined,
  ): Promise<Run[]>;
  grants(projectId: string, actor: string): Promise<{ id: string; client: string; expires: Date; writable: boolean }[]>;
  documentList(projectId: string): Promise<Omit<Source, "body">[]>;
  revoke(projectId: string, actor: string, id: string): Promise<Record<string, unknown>[]>;
  saveSettings(projectId: string, actor: string, settings: object): Promise<Record<string, unknown>[]>;
  cancelOlder(projectId: string, documentId: string): Promise<Record<string, unknown>[]>;
  lockRegeneration(projectId: string, actor: string, proposalId: string): Promise<Run[]>;
  expireProposal(id: string): Promise<Record<string, unknown>[]>;
  visibleRuns(projectId: string, actor: string, id?: string): Promise<Run[]>;
  cancel(projectId: string, actor: string, id: string): Promise<{ id: string; status: string }[]>;
  lockRun(projectId: string, actor: string, id: string): Promise<Run[]>;
  requeue(id: string): Promise<{ id: string; status: string }[]>;
  supersede(id: string): Promise<Record<string, unknown>[]>;
  proposals(projectId: string): Promise<(Proposal & { changed: boolean })[]>;
  operations(projectId: string, actor: string, manage: boolean): Promise<Record<string, unknown>[]>;
  lockProposal(projectId: string, id: string): Promise<Proposal[]>;
  targetExists(id: string, projectId: string): Promise<Record<string, unknown>[]>;
  referencesChanged(runId: string): Promise<Record<string, unknown>[]>;
  updateProposal(
    id: string,
    status: string,
    patch: object,
    documentId: string | null,
  ): Promise<Record<string, unknown>[]>;
  lockQueue(): Promise<Record<string, unknown>[]>;
  recover(): Promise<Record<string, unknown>[]>;
  expireRuns(): Promise<Record<string, unknown>[]>;
  nextRun(concurrency: number): Promise<(Run & { slug: string })[]>;
  usage(provider: string, bucket: string): Promise<{ rpm: number; tpm: number; daily: number }[]>;
  projectCount(projectId: string): Promise<{ n: number }[]>;
  reserve(
    runId: string,
    provider: string,
    bucket: string,
    calls: number,
    tokens: number,
    metricStart: number,
  ): Promise<Record<string, unknown>[]>;
  block(id: string, status: string, reason: string): Promise<Record<string, unknown>[]>;
  claim(id: string, owner: string): Promise<Run[]>;
  extend(id: string, lease: number): Promise<Record<string, unknown>[]>;
  reservation(id: string): Promise<{ calls: number; tokens: number }[]>;
  beginCall(id: string, lease: number, metric: string): Promise<Record<string, unknown>[]>;
  finishCall(id: string, lease: number, metric: string): Promise<Record<string, unknown>[]>;
  propose(
    projectId: string,
    actor: string,
    runId: string,
    documentId: string | null | undefined,
    revision: number,
    patch: object,
  ): Promise<{ id: string }[]>;
  complete(id: string, lease: number, sources: string, result: object): Promise<Record<string, unknown>[]>;
  fail(id: string, lease: number, status: string, reason: string): Promise<Record<string, unknown>[]>;
  purgeChallenges(): Promise<Record<string, unknown>[]>;
  saveChallenge(digest: string): Promise<Record<string, unknown>[]>;
  consumeChallenge(digest: string): Promise<Record<string, unknown>[]>;
  projects(actor: string): Promise<{ id: string; name: string; slug: string }[]>;
  authorize(
    projectId: string,
    actor: string,
    client: string | null | undefined,
    redirect: string | null | undefined,
    writable: boolean,
    challenge: string,
    code: string,
  ): Promise<Record<string, unknown>[]>;
  exchange(
    token: string,
    code: string,
    verifier: string,
    client: string | null | undefined,
    redirect: string | null | undefined,
  ): Promise<{ writable: boolean }[]>;
  resolveGrant(token: string, client: string | null | undefined, redirect: string | null | undefined): Promise<Grant[]>;
  lockKey(key: string): Promise<Record<string, unknown>[]>;
  findRequest(
    projectId: string,
    actor: string,
    key: string,
    request: object,
  ): Promise<{ id: string; matches: boolean }[]>;
  externalRun(
    projectId: string,
    actor: string,
    key: string,
    request: object,
    sources: string,
    result: object,
  ): Promise<{ id: string }[]>;
  registerMerge(
    projectId: string,
    repository: string,
    number: number,
    sha: string,
    delivery: string,
  ): Promise<Record<string, unknown>[]>;
  mergeList(projectId: string): Promise<{ id: string; repository: string; number: number; sha: string }[]>;
}
export type Transaction = <T>(fn: (store: Store) => Promise<T>) => Promise<T>;
export interface Agents {
  transaction: Transaction;
  provider: AiProvider;
  limits(e: Endpoint): Limits | undefined;
  endpoints(): Endpoint[];
  mock: Endpoint;
  registrations(): { projectId: string; name: string; id: number; secret: string }[];
  diff(
    projectId: string,
    m: { id: string; repository: string; sha: string; number: number },
    signal: AbortSignal,
  ): Promise<Source>;
  concurrency: number;
}
