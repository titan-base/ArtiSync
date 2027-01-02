const state = globalThis as typeof globalThis & { agentTimer?: ReturnType<typeof setInterval> };
export function startAgents(work: () => Promise<void>) {
  if (state.agentTimer) return;
  let busy = 0;
  state.agentTimer = setInterval(() => {
    if (busy >= (Number(process.env.AI_CONCURRENCY) || 4)) return;
    busy++;
    work()
      .catch(() => console.error("AIキューを処理できません。DB移行を確認してください"))
      .finally(() => busy--);
  }, 2500);
  state.agentTimer.unref();
}
