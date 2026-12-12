import { DocumentLink as Link } from "./document-link";
import type { DocumentFolder } from "@/server/domain/documents/documents";
import { documentsPath, folderPath } from "../navigation/document-navigation";

export function WorkspaceHeader({ trail, title, children }: {
  trail?: DocumentFolder[];
  title?: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
      <div className="min-w-0">
        <h1 className="text-sm font-semibold">
          <Link href={documentsPath} className="text-violet-700">ドキュメント保管庫</Link>
        </h1>
        {trail && (
          <nav aria-label="パンくず" className="mt-1 flex flex-wrap items-center gap-x-2 break-all text-sm text-slate-700">
            <Link href={documentsPath} className="hover:underline">保管庫</Link><span aria-hidden="true">/</span>
            {trail.length === 0 && <Link href={folderPath(null)} className="hover:underline">未分類の文書</Link>}
            {trail.map((folder, index) => (
              <span key={folder.id} className="inline-flex gap-2">
                {index > 0 && <span aria-hidden="true">/</span>}
                <Link href={folderPath(folder.id)} className="break-all hover:underline">{folder.name}</Link>
              </span>
            ))}
            {title && <><span aria-hidden="true">/</span><span aria-current="page">{title}</span></>}
          </nav>
        )}
      </div>
      {children}
    </header>
  );
}
