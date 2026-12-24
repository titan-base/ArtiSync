"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { panel, primaryButton, secondaryButton, textInput } from "@/components/ui/styles";
import { requestApi, workspaceApiPath } from "@/lib/api";
import { useAction } from "@/lib/use-action";
import { iconAccept, uploadTeamIcon } from "../upload-team-icon";
import { WorkspaceIcon } from "./workspace-icon";

// チーム名とアイコンの変更。
export function TeamInfo({ slug, name, iconId }: { slug: string; name: string; iconId: string | null }) {
  const router = useRouter();
  const [draft, setDraft] = useState(name);
  const { pending, error, run } = useAction();

  async function update(action: () => Promise<unknown>) {
    if (await run(action)) router.refresh();
  }

  return (
    <section aria-labelledby="team-info" className={panel}>
      <h3 id="team-info" className="mb-3 font-semibold">チーム情報</h3>
      <form className="flex flex-wrap items-end gap-3 text-sm" onSubmit={(event) => {
        event.preventDefault();
        void update(() => requestApi(workspaceApiPath(slug), { method: "PATCH", json: { name: draft.trim() } }));
      }}>
        <label className="grid grow gap-1">チーム名
          <input required maxLength={120} value={draft} onChange={(event) => setDraft(event.target.value)} className={textInput} />
        </label>
        <button disabled={pending || !draft.trim() || draft.trim() === name} className={primaryButton}>名前を変更</button>
      </form>
      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
        <WorkspaceIcon slug={slug} name={name} iconId={iconId} className="size-12" />
        <label className={`${secondaryButton} cursor-pointer focus-within:outline-2`}>アイコンを選ぶ
          <input type="file" accept={iconAccept} disabled={pending} className="sr-only" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void update(() => uploadTeamIcon(slug, file));
          }} />
        </label>
        {iconId && <button type="button" disabled={pending} className={secondaryButton}
          onClick={() => void update(() => requestApi(workspaceApiPath(slug, "/icon"), { method: "DELETE" }))}>アイコンを外す</button>}
        <span className="text-xs text-slate-500">PNG・JPEG・WebP、2 MB まで</span>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
    </section>
  );
}
