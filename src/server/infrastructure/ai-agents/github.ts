import { z } from "zod";
import { Problem, confidential, type Source } from "../../domain/ai-agents/types";
export function registrations() {
  const schema = z.array(
    z.object({
      projectId: z.uuid(),
      name: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
      id: z.number().int().positive(),
      secret: z.string().min(24),
      token: z.string().optional(),
      exclude: z.array(z.string()).default([]),
    }),
  );
  try {
    return schema.parse(JSON.parse(process.env.AI_GITHUB_REPOSITORIES || "[]"));
  } catch {
    return [];
  }
}
export async function diff(
  projectId: string,
  m: { id: string; repository: string; sha: string; number: number },
  signal: AbortSignal,
): Promise<Source> {
  const r = registrations().find((r) => r.projectId === projectId && String(r.id) === m.repository);
  if (!r) throw new Problem(404, "連携が解除されました");
  const response = await fetch("https://api.github.com/repos/" + r.name + "/commits/" + m.sha, {
    signal,
    redirect: "error",
    headers: { Accept: "application/vnd.github+json", ...(r.token ? { Authorization: "Bearer " + r.token } : {}) },
  });
  if (!response.ok) throw new Problem(503, "GitHub 差分を取得できません");
  const data = z
    .object({
      sha: z.literal(m.sha),
      files: z.array(
        z.object({ filename: z.string(), previous_filename: z.string().optional(), patch: z.string().optional() }),
      ),
    })
    .parse(await response.json());
  const skip = (path: string) =>
    /(^|\/)(\.env|\.ssh|\.aws|credentials|secrets?)|\.(key|pem|p12|pfx)$/i.test(path) ||
    r.exclude.some((prefix) => path.startsWith(prefix));
  const body = data.files
    .filter((f) => f.patch && !skip(f.filename) && !skip(f.previous_filename || "") && !confidential(f.patch))
    .map((f) => f.filename + "\n" + f.patch)
    .join("\n");
  if (!body || Buffer.byteLength(body) > 96000 || data.files.length >= 300)
    throw new Problem(422, "差分を取得できないか対象が大きすぎます");
  return { id: m.id, title: r.name + " #" + m.number + " " + m.sha, body, revision: 1 };
}
