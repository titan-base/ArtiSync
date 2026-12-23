"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { InviteDuration } from "@/server/domain/invites/invites";
import { dangerButton, panel, primaryButton, secondaryButton, textInput } from "@/components/ui/styles";
import { requestApi, workspaceApiPath } from "@/lib/api";
import { useAction } from "@/lib/use-action";

export type InviteLinkItem = { id: string; email: string | null; expiresAt: Date | null; active: boolean };

const durations: { value: InviteDuration; label: string }[] = [
  { value: "1d", label: "1日" }, { value: "7d", label: "7日" }, { value: "30d", label: "30日" }, { value: "never", label: "期限なし" },
];
// サーバーとブラウザーで表示が変わらないよう、時間帯を固定する。
const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo" });

export function InviteLinks({ slug, links }: { slug: string; links: InviteLinkItem[] }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [duration, setDuration] = useState<InviteDuration>("7d");
  const [shown, setShown] = useState<{ url: string; copied: boolean }>();
  const { pending, error, run } = useAction();
  const path = (suffix = "") => workspaceApiPath(slug, `/invite-links${suffix}`);

  // コピーできないブラウザーでも渡せるよう、リンクを画面にも出す。
  async function share(token: string) {
    const url = new URL(`/invite/${token}`, window.location.origin).href;
    const copied = await navigator.clipboard.writeText(url).then(() => true, () => false);
    setShown({ url, copied });
  }

  return (
    <section aria-labelledby="invite-links" className={panel}>
      <h3 id="invite-links" className="mb-1 font-semibold">招待リンク</h3>
      <p className="mb-3 text-xs text-slate-600">メールアドレスを空にすると誰でも使えるリンクになり、参加には承認が要ります。宛先を入れると、その人だけが承認なしで参加できます。メールは送りません。</p>
      <form className="flex flex-wrap items-end gap-3 text-sm" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const { token } = await requestApi<{ token: string }>(path(), { method: "POST", json: { email: email.trim() || undefined, duration } });
          setEmail("");
          await share(token);
          router.refresh();
        });
      }}>
        <label className="grid grow gap-1">宛先のメールアドレス（任意）
          <input type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className={textInput} />
        </label>
        <label className="grid gap-1">期限
          <select value={duration} onChange={(event) => setDuration(event.target.value as InviteDuration)} className={textInput}>
            {durations.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <button disabled={pending} className={primaryButton}>リンクを作る</button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      {shown && <div role="status" className="mt-3 grid gap-1 rounded-lg bg-violet-50 p-3 text-sm">
        <span>{shown.copied ? "コピーしました" : "このリンクをコピーして渡してください"}</span>
        <input readOnly aria-label="招待リンク" value={shown.url} onFocus={(event) => event.target.select()} className={textInput} />
      </div>}
      {links.length > 0 && <ul className="mt-4 divide-y divide-slate-200 text-sm">
        {links.map((link) => (
          <li key={link.id} className="flex flex-wrap items-center gap-2 py-3">
            <div className="min-w-40 grow">
              <p className="break-all font-medium">{link.email ?? "誰でも使えるリンク（承認あり）"}</p>
              <p className="text-xs text-slate-600">
                {link.expiresAt ? `${dateFormat.format(new Date(link.expiresAt))} まで` : <strong className="text-amber-800">期限なし</strong>}
                {!link.active && <strong className="ml-2 text-rose-700">期限切れ</strong>}
              </p>
            </div>
            {link.active && <button type="button" disabled={pending} className={secondaryButton} onClick={() => void run(async () => {
              const { token } = await requestApi<{ token: string }>(path(`/${link.id}/token`));
              await share(token);
            })}>コピー</button>}
            <button type="button" disabled={pending} className={dangerButton} onClick={() => {
              if (!window.confirm("この招待リンクを取り消しますか？")) return;
              void run(() => requestApi(path(`/${link.id}`), { method: "DELETE" })).then((revoked) => {
                if (revoked) setShown(undefined);
                // 失敗したときも、ほかの人の変更を反映するために読み直す。
                router.refresh();
              });
            }}>取り消す</button>
          </li>
        ))}
      </ul>}
    </section>
  );
}
