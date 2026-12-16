import type { DocumentSummary } from "@/server/domain/documents/documents";
import { entryPath } from "../navigation/document-navigation";
import { DocumentLink } from "./document-link";
import { WorkspaceMenu, workspaceMenuItem } from "./workspace-menu";

function TabTarget({ entry, active, onSelect, className, pinned }: {
  entry: DocumentSummary;
  active: boolean;
  onSelect?: (id: string) => void;
  className: string;
  pinned?: boolean;
}) {
  const label = <>{pinned && <span className="mr-1 text-xs text-violet-700" aria-label="固定済み">◆</span>}{entry.title}</>;
  const props = { title: entry.title, className, "aria-current": active ? "page" as const : undefined };
  return onSelect
    ? <button type="button" {...props} onClick={() => onSelect(entry.id)}>{label}</button>
    : <DocumentLink {...props} href={entryPath(entry.id)}>{label}</DocumentLink>;
}

export function DocumentTabs({ entries, onSelect, activeId, pinned, onPin, onMove, onClose, onCloseAll, onCreate }: {
  entries: DocumentSummary[];
  onSelect?: (id: string) => void;
  activeId: string;
  pinned: readonly string[];
  onPin: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onClose: (id: string) => void;
  onCloseAll: () => void;
  onCreate?: () => void;
}) {
  return (
    <nav aria-label={onSelect ? "右ペインのタブ" : "左ペインのタブ"} className="relative z-30 flex shrink-0 items-center border-b border-slate-200 bg-slate-50">
      <ul className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
        {entries.map((entry) => (
          <li key={entry.id} className={`flex max-w-60 shrink-0 items-center gap-1 border-r border-slate-200 pr-1 ${entry.id === activeId ? "bg-white text-violet-800" : "text-slate-600"}`}>
            <TabTarget entry={entry} active={entry.id === activeId} onSelect={onSelect} pinned={pinned.includes(entry.id)}
              className="truncate px-3 py-2 text-sm hover:text-violet-800" />
            <button type="button" aria-label={`${entry.title}のタブを閉じる`} onClick={() => onClose(entry.id)}
              className="shrink-0 rounded px-2 py-1 hover:bg-slate-200">×</button>
          </li>
        ))}
      </ul>
      {onCreate && <button type="button" aria-label="文書を新規作成" title="文書を新規作成"
        onClick={onCreate} className="rounded px-2 py-1 text-slate-700 hover:bg-slate-200">＋</button>}
      <WorkspaceMenu label="タブ一覧" symbol="⌄">
        <button type="button" className={workspaceMenuItem} onClick={() => onPin(activeId)}>
          {pinned.includes(activeId) ? "現在のタブの固定を解除" : "現在のタブを固定"}
        </button>
        <button type="button" className={workspaceMenuItem} disabled={entries[0]?.id === activeId}
          onClick={() => onMove(activeId, -1)}>現在のタブを左に移動</button>
        <button type="button" className={workspaceMenuItem} disabled={entries.at(-1)?.id === activeId}
          onClick={() => onMove(activeId, 1)}>現在のタブを右に移動</button>
        <button type="button" className={workspaceMenuItem} onClick={onCloseAll}>
          {entries.some((entry) => pinned.includes(entry.id)) ? "固定していないタブを閉じる" : "すべてのタブを閉じる"}
        </button>
        <div className="my-1 border-t border-slate-200" />
        {entries.map((entry) => (
          <TabTarget key={entry.id} entry={entry} active={entry.id === activeId} onSelect={onSelect}
            className={`${workspaceMenuItem} truncate aria-[current=page]:bg-violet-50 aria-[current=page]:text-violet-800`} />
        ))}
      </WorkspaceMenu>
    </nav>
  );
}
