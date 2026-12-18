import Link from "next/link";
import type { DocumentFolder } from "@/server/domain/documents/documents";
import { folderPath } from "../navigation/document-navigation";
import { DocumentLink } from "./document-link";

export function WorkspaceHeader({ workspace, projectName, trail, title, children }: {
  workspace: { name: string; href: string };
  projectName: string;
  trail: DocumentFolder[];
  title?: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold">
          <Link href={workspace.href} className="break-all text-violet-700">{workspace.name}</Link>
        </p>
        <nav aria-label="パンくず" className="mt-1 flex flex-wrap items-center gap-x-2 break-all text-sm text-slate-700">
          <DocumentLink href={folderPath(null)} className="hover:underline">{projectName}</DocumentLink>
          {trail.map((folder) => (
            <span key={folder.id} className="inline-flex gap-2">
              <span aria-hidden="true">/</span>
              <DocumentLink href={folderPath(folder.id)} className="break-all hover:underline">{folder.name}</DocumentLink>
            </span>
          ))}
          {title && <><span aria-hidden="true">/</span><span aria-current="page">{title}</span></>}
        </nav>
      </div>
      {children}
    </header>
  );
}
