import type { ReactNode } from "react";

export const workspaceMenuItem = "block w-full rounded px-3 py-2 text-left text-sm hover:bg-slate-100 focus-visible:bg-slate-100 disabled:opacity-50";

export function WorkspaceMenu({ label, symbol, children }: { label: string; symbol: string; children: ReactNode }) {
  return (
    <details className="relative shrink-0" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }} onKeyDown={(event) => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary aria-label={label} title={label}
        className="cursor-pointer list-none rounded px-2 py-1 text-slate-700 hover:bg-slate-200 [&::-webkit-details-marker]:hidden">{symbol}</summary>
      <div className="absolute right-0 top-full z-40 mt-1 max-h-[50dvh] w-56 max-w-[80vw] overflow-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
        onClick={(event) => {
          if (!(event.target instanceof Element) || !event.target.closest("button:not(:disabled), a")) return;
          const menu = event.currentTarget.closest("details");
          menu?.querySelector("summary")?.focus();
          if (menu) menu.open = false;
        }}>
        {children}
      </div>
    </details>
  );
}
