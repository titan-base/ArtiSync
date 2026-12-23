import { useState } from "react";
import { entryPath } from "../navigation/document-navigation";
import { WorkspaceMenu, workspaceMenuItem } from "./workspace-menu";

export function DocumentActions({ id, title, dirty, saving, blocked, deleting, moving, saveFailed, reading, readOnly, onSave, onDelete, onRename, onReading }: {
  id: string;
  title: string;
  dirty: boolean;
  saving: boolean;
  blocked: boolean;
  deleting: boolean;
  moving: boolean;
  saveFailed: boolean;
  reading: boolean;
  readOnly?: boolean;
  onRename: () => void;
  onReading: () => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  const [copyStatus, setCopyStatus] = useState("");

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(entryPath(id), window.location.href).href);
      setCopyStatus("コピー済み");
    } catch {
      setCopyStatus("コピーできませんでした");
    }
  }

  return (
    <div className="flex items-center gap-2 text-sm">
      <span role="status" className="text-xs text-slate-600">{readOnly ? copyStatus || "閲覧のみ" : deleting ? "削除中…" : moving ? "移動中…" : copyStatus || (saving ? "自動保存中…" : saveFailed ? "保存に失敗" : dirty ? "未保存" : "自動保存済み")}</span>
      {saveFailed && dirty && <button onClick={onSave} disabled={saving || blocked || deleting || moving || !title.trim()}
        className="rounded-lg bg-violet-700 px-3 py-2 font-semibold text-white disabled:opacity-50">
        保存を再試行
      </button>}
      <WorkspaceMenu label="文書の操作" symbol="⋯">
        {!readOnly && <>
          <button type="button" onClick={onReading} className={workspaceMenuItem}>{reading ? "編集に戻る" : "閲覧ビュー"}</button>
          <button type="button" onClick={onRename} disabled={deleting || moving} className={workspaceMenuItem}>名前を変更</button>
        </>}
        <a href={entryPath(id)} target="_blank" rel="noopener" className={workspaceMenuItem}>別のタブで開く</a>
        <button type="button" onClick={async () => {
          await copyLink();
          window.setTimeout(() => setCopyStatus(""), 2500);
        }} className={workspaceMenuItem}>文書リンクをコピー</button>
        {!readOnly && <>
          <div className="my-1 border-t border-slate-200" />
          <button type="button" onClick={onDelete} disabled={saving || deleting || moving} className={`${workspaceMenuItem} text-rose-700`}>
            {deleting ? "削除中…" : "文書を削除"}
          </button>
        </>}
      </WorkspaceMenu>
    </div>
  );
}
