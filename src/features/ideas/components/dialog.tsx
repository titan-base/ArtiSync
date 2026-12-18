import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { groupName, projectName } from "@/lib/ideas";

type Options = {
  title: string;
  message?: string;
  action?: string;
  danger?: boolean;
  field?: "name" | "group";
  value?: string;
  folders?: { id: string; name: string }[];
  parent?: string | null;
  submit?: (name: string, parent: string | null) => void;
  cancel?: () => void;
};

export function useDialog() {
  const [options, show] = useState<Options>();
  const dialog = options && <Dialog key={options.title} options={options} dismiss={() => show(undefined)} />;
  return { show, dialog };
}

function Dialog({ options, dismiss }: { options: Options; dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [error, setError] = useState("");
  useEffect(() => {
    const element = ref.current!;
    element.showModal();
    element.querySelector("input")?.select();
    return () => element.close();
  }, []);
  function cancel() {
    dismiss();
    options.cancel?.();
  }
  return <dialog className="idea-dialog" ref={ref} aria-labelledby={titleId}
    onCancel={e => { e.preventDefault(); cancel(); }}>
    <form onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const name = String(data.get("name") ?? "").trim();
      if (options.field) {
        const result = (options.field === "group" ? groupName : projectName).safeParse(name);
        if (!result.success) {
          setError(result.error.issues[0].message);
          e.currentTarget.querySelector("input")?.focus();
          return;
        }
      }
      dismiss();
      options.submit?.(name, String(data.get("parent") || "") || null);
    }}>
      <h2 id={titleId}>{options.title}</h2>
      {options.message && <p className="whitespace-pre-line break-all">{options.message}</p>}
      {options.field && <label>名前<input name="name" defaultValue={options.value} />
        {error && <span role="alert">{error}</span>}</label>}
      {options.folders && <label>{options.field ? "作成先" : "移動先"}
        <select name="parent" defaultValue={options.parent ?? ""}>
          <option value="">アイデア直下</option>
          {options.folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>}
      <div className="mt-5 flex justify-end gap-2">
        {options.submit && <button type="button" onClick={cancel}>キャンセル</button>}
        <button className={options.danger ? "danger" : "primary"}>{options.action ?? "閉じる"}</button>
      </div>
    </form>
  </dialog>;
}

export function Popup({ x, y, close, children }: {
  x: number; y: number; close: () => void; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const menu = ref.current!;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + "px";
    menu.querySelector("button")?.focus();
  }, [x, y]);
  useEffect(() => {
    const menu = ref.current!;
    function outside(e: Event) {
      if (!menu.contains(e.target as Node)) close();
    }
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [close]);
  return createPortal(<div ref={ref} className="idea-popup" onClick={close}
    onKeyDown={e => { if (e.key === "Escape") close(); }}>{children}</div>, document.body);
}
