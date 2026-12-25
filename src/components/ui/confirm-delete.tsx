"use client";

import { useState } from "react";
import { dangerButton, secondaryButton, textInput } from "./styles";
import { useAction } from "@/lib/use-action";

// 戻せない削除の確認。名前を入力するまで削除できない。
export function ConfirmDelete({ label, name, description, onDelete }: {
  label: string;
  name: string;
  description: string;
  onDelete: (confirmation: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const { pending, error, run } = useAction();
  if (!open) return <button type="button" className={dangerButton} onClick={() => setOpen(true)}>{label}</button>;

  return (
    <form className="grid gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm" onSubmit={(event) => {
      event.preventDefault();
      void run(() => onDelete(confirmation));
    }}>
      <p>{description}</p>
      <label className="grid gap-1">確認のため「{name}」と入力してください
        <input autoFocus autoComplete="off" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className={textInput} />
      </label>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex gap-2">
        <button disabled={pending || confirmation !== name} className={dangerButton}>{pending ? "削除中…" : "完全に削除"}</button>
        <button type="button" disabled={pending} className={secondaryButton} onClick={() => { setOpen(false); setConfirmation(""); }}>キャンセル</button>
      </div>
    </form>
  );
}
