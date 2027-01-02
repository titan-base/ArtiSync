import { createSessions } from "./application/ai-agents/service";
import { worker } from "./application/ai-agents/worker";
import { github } from "./application/ai-agents/github";
import { createMcpService } from "./application/ai-agents/mcp";
import { transaction } from "./infrastructure/ai-agents/store";
import { limits, provider, endpoints, mock } from "./infrastructure/ai-agents/providers";
import { registrations, diff } from "./infrastructure/ai-agents/github";
import { startAgents as start } from "./infrastructure/ai-agents/timer";
const deps = {
  transaction,
  limits,
  provider,
  endpoints,
  mock,
  registrations,
  diff,
  concurrency: Number(process.env.AI_CONCURRENCY) || 4,
};
export const session = createSessions(deps);
export const { work } = worker(deps);
export const { receive } = github(deps);
export const mcp = createMcpService(transaction);
export const startAgents = () => start(work);
