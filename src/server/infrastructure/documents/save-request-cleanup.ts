import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { deleteExpiredDocumentSaveRequests } from "./documents";

const cleanupIntervalMs = 60 * 60 * 1000;
const cleanupStarted = Symbol.for("artisync.documentSaveRequestCleanupStarted");
const cleanupState: typeof globalThis & { [cleanupStarted]?: boolean } = globalThis;

export function startDocumentSaveRequestCleanup() {
  if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD || cleanupState[cleanupStarted]) return;
  cleanupState[cleanupStarted] = true;

  async function cleanup() {
    try {
      await deleteExpiredDocumentSaveRequests();
    } catch (error) {
      const cause = error instanceof Error ? error.cause ?? error : error;
      if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === "42P01") {
        console.warn("Document save request cleanup is waiting for database migrations.");
        return;
      }
      console.error("Failed to delete expired document save requests", error);
    } finally {
      setTimeout(cleanup, cleanupIntervalMs).unref();
    }
  }

  void cleanup();
}
