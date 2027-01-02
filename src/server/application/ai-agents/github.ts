import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Problem } from "../../domain/ai-agents/types";
import type { Agents, Store } from "../../domain/ai-agents/ports";

export function github({ transaction, registrations }: Pick<Agents, "transaction" | "registrations">) {
  async function receive(raw: string, signature: string, delivery: string) {
    const payload = JSON.parse(raw);
    const repo = registrations().find((r) => r.id === payload?.repository?.id);
    if (
      !repo ||
      !/^sha256=[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature.slice(7), "hex"), createHmac("sha256", repo.secret).update(raw).digest())
    )
      throw new Problem(403, "署名が一致しません");
    const event = z
      .object({
        repository: z.object({ id: z.number(), full_name: z.string() }),
        action: z.string(),
        number: z.number().int().positive(),
        pull_request: z.object({
          merged: z.boolean(),
          base: z.object({ ref: z.string() }),
          merge_commit_sha: z.string().nullable(),
        }),
      })
      .parse(payload);
    if (repo.name !== event.repository.full_name) throw new Problem(403, "登録先が一致しません");
    const pr = event.pull_request;
    if (event.action !== "closed" || !pr.merged || pr.base.ref !== "main") return false;
    const sha = z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .parse(pr.merge_commit_sha);
    return transaction(
      async (t) => (await t.registerMerge(repo.projectId, String(repo.id), event.number, sha, delivery)).length > 0,
    );
  }
  async function merges(t: Store, id: string) {
    const rows = await t.mergeList(id);
    const repos = registrations().filter((r) => r.projectId === id);
    return rows.flatMap((m) => {
      const repo = repos.find((r) => String(r.id) === m.repository);
      return repo ? [{ ...m, name: repo.name }] : [];
    });
  }
  return { receive, merges };
}
