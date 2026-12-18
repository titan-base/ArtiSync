"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ConfirmDelete } from "@/components/ui/confirm-delete";
import { panel, primaryButton, secondaryButton, textInput } from "@/components/ui/styles";
import { requestApi, workspaceApiPath } from "@/lib/api";
import { useAction } from "@/lib/use-action";

type ProjectItem = { id: string; name: string };

export function ProjectList({ slug, projects, canEdit, canDelete }: {
  slug: string;
  projects: ProjectItem[];
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const { pending, error, run } = useAction();

  return (
    <section aria-labelledby="projects" className={panel}>
      <h2 id="projects" className="mb-3 font-semibold">プロジェクト</h2>
      {canEdit && <form className="flex flex-wrap items-end gap-3 text-sm" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await requestApi(workspaceApiPath(slug, "/projects"), { method: "POST", json: { name: name.trim() } });
          setName("");
          router.refresh();
        });
      }}>
        <label className="grid grow gap-1">新しいプロジェクトの名前
          <input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className={textInput} />
        </label>
        <button disabled={pending || !name.trim()} className={primaryButton}>プロジェクトを作る</button>
      </form>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      {projects.length ? <ul className="mt-3 divide-y divide-slate-200">
        {projects.map((project) => <ProjectRow key={project.id} slug={slug} project={project} canEdit={canEdit} canDelete={canDelete} />)}
      </ul> : <p className="mt-3 text-sm text-slate-600">プロジェクトはまだありません。</p>}
    </section>
  );
}

function ProjectRow({ slug, project, canEdit, canDelete }: { slug: string; project: ProjectItem; canEdit: boolean; canDelete: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState<string>();
  const { pending, error, run } = useAction();
  const path = workspaceApiPath(slug, `/projects/${project.id}`);

  return (
    <li className="grid gap-2 py-3 text-sm">
      {draft === undefined ? <div className="flex flex-wrap items-center gap-2">
        <Link href={`/w/${slug}/p/${project.id}/documents`} className="min-w-40 grow break-all font-medium text-violet-700 hover:underline">{project.name}</Link>
        {canEdit && <button type="button" className={secondaryButton} onClick={() => setDraft(project.name)}>名前を変更</button>}
        {canDelete && <ConfirmDelete label="削除" name={project.name} description="プロジェクトと、その中の文書・フォルダがすべて消えます。元に戻せません。"
          onDelete={async (confirmation) => {
            await requestApi(path, { method: "DELETE", json: { confirmation } });
            router.refresh();
          }} />}
      </div> : <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await requestApi(path, { method: "PATCH", json: { name: draft.trim() } });
          setDraft(undefined);
          router.refresh();
        });
      }}>
        <input autoFocus required maxLength={120} aria-label="プロジェクト名" value={draft} onChange={(event) => setDraft(event.target.value)} className={`${textInput} grow`} />
        <button disabled={pending || !draft.trim()} className={primaryButton}>保存</button>
        <button type="button" disabled={pending} className={secondaryButton} onClick={() => setDraft(undefined)}>キャンセル</button>
      </form>}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
    </li>
  );
}
