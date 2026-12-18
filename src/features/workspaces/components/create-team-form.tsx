"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { primaryButton, textInput } from "@/components/ui/styles";
import { requestApi } from "@/lib/api";
import { useAction } from "@/lib/use-action";
import { iconAccept, uploadTeamIcon } from "../upload-team-icon";

export function CreateTeamForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<File>();
  const [warning, setWarning] = useState("");
  const { pending, error, run } = useAction();

  return (
    <form className="grid gap-3 text-sm" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      setWarning("");
      void run(async () => {
        const { slug } = await requestApi<{ slug: string }>("/workspaces", { method: "POST", json: { name: name.trim() } });
        // チームはもうできているので、画像だけが失敗したときは作り直させない。
        if (icon) {
          await uploadTeamIcon(slug, icon).catch((failure: unknown) => {
            setWarning(`チームは作りましたが、アイコンを保存できませんでした。${failure instanceof Error ? failure.message : ""}`);
          });
        }
        setName("");
        setIcon(undefined);
        form.reset();
        router.replace(`/?team=${slug}`, { scroll: false });
        router.refresh();
      });
    }}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid grow gap-1">チーム名
          <input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className={textInput} />
        </label>
        <label className="grid gap-1">アイコン（任意）
          <input type="file" accept={iconAccept} onChange={(event) => setIcon(event.target.files?.[0])} className="max-w-56 text-xs" />
        </label>
        <button disabled={pending || !name.trim()} className={primaryButton}>{pending ? "作成中…" : "チームを作る"}</button>
      </div>
      {(error || warning) && <p role="alert" className="text-rose-700">{error || warning}</p>}
    </form>
  );
}
