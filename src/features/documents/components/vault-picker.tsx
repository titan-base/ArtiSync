import { DocumentLink as Link } from "./document-link";
import type { DocumentFolder } from "@/server/domain/documents/documents";
import { folderPath } from "../navigation/document-navigation";
import { FolderMenu, type FolderAction } from "./folder-menu";
import type { ReactNode } from "react";

export function VaultPicker({ folders, onCreate, onRename, onDelete, children }: {
  folders: DocumentFolder[];
  onCreate: () => void;
  onRename: FolderAction;
  onDelete: FolderAction;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 px-5 py-10 sm:px-8 sm:py-12">
      <section aria-labelledby="personal-vaults">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <h2 id="personal-vaults" className="text-xl font-semibold tracking-tight sm:text-2xl">個人</h2>
          <button onClick={onCreate} className="rounded-lg bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-800">
            ＋ 新規保管庫
          </button>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {folders.map((folder) => (
            <li key={folder.id} className="relative">
              <Link href={folderPath(folder.id)} className="flex h-full min-w-0 flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 hover:border-violet-300">
                <FolderIcon />
                <span className="break-all pr-8 font-semibold">{folder.name}</span>
              </Link>
              <div className="absolute right-3 top-3"><FolderMenu folder={folder} onRename={onRename} onDelete={onDelete} /></div>
            </li>
          ))}
        </ul>
        {children}
      </section>
      <section aria-labelledby="team-vaults" className="border-t border-slate-200 pt-7">
        <h2 id="team-vaults" className="mb-4 text-xl font-semibold tracking-tight sm:text-2xl">チーム</h2>
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-600">
          表示できるチームのグループはありません。
        </p>
      </section>
    </div>
  );
}

function FolderIcon() {
  return (
    <span aria-hidden="true" className="relative mt-2 block h-6 w-9 rounded-sm bg-violet-200 before:absolute before:-top-1.5 before:left-0 before:h-2 before:w-4 before:rounded-t-sm before:bg-violet-300" />
  );
}
