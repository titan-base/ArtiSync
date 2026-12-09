export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startDocumentSaveRequestCleanup } = await import("./server/infrastructure/documents/save-request-cleanup");
    startDocumentSaveRequestCleanup();
  }
}
