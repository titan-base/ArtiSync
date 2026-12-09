import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DocumentsScreen } from "@/features/documents/components/documents-screen";
import { documentService, getDocumentOwner } from "@/server/bootstrap";

export default function DocumentsPage() {
  return (
    <Suspense fallback={<p role="status" className="p-6">ドキュメントを読み込み中…</p>}>
      <AuthenticatedDocuments />
    </Suspense>
  );
}

async function AuthenticatedDocuments() {
  const owner = await getDocumentOwner(await headers());
  if (!owner) redirect("/login");

  const { folders, entries } = await documentService.list(owner);
  return <DocumentsScreen key={owner} ownerId={owner} initialFolders={folders} initialEntries={entries} />;
}
