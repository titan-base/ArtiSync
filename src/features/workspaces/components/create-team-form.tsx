"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { primaryButton, textInput } from "@/components/ui/styles";
import { requestApi } from "@/lib/api";
import { useAction } from "@/lib/use-action";

export function CreateTeamForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const { pending, error, run } = useAction();

  return (
    <form className="grid gap-3 text-sm" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      void run(async () => {
        const { slug } = await requestApi<{ slug: string }>("/workspaces", { method: "POST", json: { name: name.trim() } });
        setName("");
        form.reset();
        router.replace(`/?team=${slug}`, { scroll: false });
        router.refresh();
      });
    }}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid grow gap-1">チーム名
          <input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className={textInput} />
        </label>
        <button disabled={pending || !name.trim()} className={primaryButton}>{pending ? "作成中…" : "チームを作る"}</button>
      </div>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
    </form>
  );
}
