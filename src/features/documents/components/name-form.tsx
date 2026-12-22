"use client";

import { useState, type FormEvent } from "react";

export function NameForm({ label, initialName = "", onSubmit, onClose }: {
  label: string;
  initialName?: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !name.trim()) return;
    setPending(true);
    setError("");
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作に失敗しました。");
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-violet-300/30 bg-white p-4">
      <label className="block text-sm font-medium">
        {label}
        <input autoFocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)}
          className="mt-2 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2" />
      </label>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex gap-3">
        <button disabled={pending || !name.trim()} className="rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {pending ? "処理中…" : "確定"}
        </button>
        <button disabled={pending} type="button" onClick={onClose} className="px-2 text-sm text-slate-700">キャンセル</button>
      </div>
    </form>
  );
}
