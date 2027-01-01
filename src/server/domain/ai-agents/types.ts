export type Scope = { actor: string; projectId: string; slug: string };
export type Feature = "summary" | "change" | "create" | "compare" | "search";
export type Job = {
  feature: Feature;
  targetIds: string[];
  instruction: string;
  mode: "fixed" | "single" | "multi";
  rag: boolean;
  mergeId?: string;
  eventRevision?: number;
  shared?: boolean;
};
export type Endpoint = { provider: "mock" | "gemini" | "groq"; model: string };
export type Settings = {
  default: Endpoint;
  overrides: Partial<Record<Feature, Endpoint>>;
  consents: string[];
  daily: number;
  onVersion?: boolean;
  codeConsents?: string[];
};
export type Source = { id: string; title: string; revision: number; body: string };
export type Citation = { id: string; quote: string };
export type Patch = { before: string; after: string; title: string };
export type Answer = { answer: string; citations: Citation[]; patch: Patch | null; insufficient: boolean };
export type Role = "planner" | "writer" | "checker" | "verifier";
export type Output = Answer | { steps: ("writer" | "checker")[] } | { supported: boolean };
export const promptVersion = "document-v1";
export type Metric = {
  role: Role;
  input: number | null;
  output: number | null;
  model: string;
  ms: number;
  version: string;
  error?: "transport" | "invalid_output" | "aborted" | "provider";
};
export type StoredMetric = Omit<Metric, "ms"> & {
  ms: number | null;
  pending?: boolean;
  estimate: number;
  accountedTokens?: number;
};
export interface AiProvider {
  outputLimit(role: Role): number;
  generate(
    endpoint: Endpoint,
    role: Role,
    data: string,
    signal: AbortSignal,
    allowPatch?: boolean,
  ): Promise<{ output: Output; metric: Metric }>;
}
export class Problem extends Error {
  constructor(
    public status: 403 | 404 | 409 | 422 | 503,
    message: string,
  ) {
    super(message);
  }
}
export function requireValue<T>(v: T | undefined | null): T {
  if (!v) throw new Problem(404, "対象が見つかりません");
  return v;
}
export function edit(allowed: boolean) {
  if (!allowed) throw new Problem(403, "権限がありません");
}
export function replace(body: string, { before, after }: Patch) {
  const at = body.indexOf(before);
  if (!before || !after.trim() || before === after || at < 0 || at !== body.lastIndexOf(before))
    throw new Problem(409, "置換箇所を一意に特定できません");
  return body.slice(0, at) + after + body.slice(at + before.length);
}
export function grounded(a: Answer, sources: Source[], compare: boolean) {
  return (
    !a.insufficient &&
    new Set(a.citations.map((c) => c.id)).size >= (compare ? 2 : 1) &&
    a.citations.every((c) => c.quote.trim() && sources.some((s) => s.id === c.id && s.body.includes(c.quote)))
  );
}
export function confidential(value: string) {
  return /-----BEGIN [^-]*PRIVATE KEY|bearer\s+\S+|(?:password|secret|token|api[_-]?key)\s*["']?\s*[:=]|AIza[\w-]{25,}|(?:sk-|gsk_|gh[pousr]_|github_pat_|AKIA)[\w-]{12,}/i.test(
    value,
  );
}
export interface TargetAdapter {
  targetType: string;
  capabilities: string[];
  get(id: string): Promise<Source>;
  search(query: string): Promise<Source[]>;
  apply(id: string | null, revision: number, patch: Patch, undo: boolean): Promise<{ id: string; revision: number }>;
}
export type Run = Endpoint & {
  id: string;
  actor: string;
  project_id: string;
  request: Job;
  status: string;
  mine?: boolean;
  lease_version: number;
  sources: Omit<Source, "body">[];
  metrics: StoredMetric[];
};
export type Proposal = {
  id: string;
  document_id: string | null;
  revision: number;
  actor: string;
  patch: Patch;
  status: string;
  run_id: string;
};
export type Access = { edit: boolean; manage: boolean; settings: Settings };
export type Limits = { bucket: string; rpm: number; tpm: number; daily: number };

export class TransportFailure extends Problem {
  constructor() {
    super(503, "一時的な通信障害");
  }
}
export class InvalidOutput extends Problem {
  constructor(readonly metric?: Metric) {
    super(422, "応答形式が不正です");
  }
}
export class UnknownMethod extends Problem {
  constructor() {
    super(422, "未対応のメソッドまたはツールです");
  }
}
