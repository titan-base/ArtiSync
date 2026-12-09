import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { deleteExpiredDocumentSaveRequests } from "./documents";

const cleanupIntervalMs = 60 * 60 * 1000;

export function startDocumentSaveRequestCleanup() {
  if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) return;

  async function cleanup() {
    try {
      await deleteExpiredDocumentSaveRequests();
    } catch (error) {
      console.error("Failed to delete expired document save requests", error);
    } finally {
      setTimeout(cleanup, cleanupIntervalMs).unref();
    }
  }

  void cleanup();
}
