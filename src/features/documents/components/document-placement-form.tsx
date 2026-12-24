import { useState } from "react";
import type { DocumentFolder, DocumentPlacement, DocumentSummary } from "@/server/domain/documents/documents";
import { getFolderTrail } from "../navigation/document-navigation";

export type PlacementTarget =
  | { kind: "folders"; item: DocumentFolder }
  | { kind: "entries"; item: DocumentSummary };

export function DocumentPlacementForm({ target, folders, entries, project, projects, onSubmit, onClose }: {
  target: PlacementTarget;
  folders: DocumentFolder[];
  entries: DocumentSummary[];
  project: { id: string; name: string };
  projects: { id: string; name: string }[];
  onSubmit: (placement: DocumentPlacement) => Promise<void>;
  onClose: () => void;
}) {
  const [projectId, setProjectId] = useState(project.id);
  const elsewhere = projectId !== project.id;
  const [parent, setParent] = useState((target.kind === "folders" ? target.item.parentId : target.item.folderId) ?? "");
  const [before, setBefore] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const destinations = folders.filter((folder) => target.kind !== "folders" ||
    !getFolderTrail(folders, folder.id).some((ancestor) => ancestor.id === target.item.id));
  const siblings = target.kind === "folders"
    ? folders.filter((folder) => folder.parentId === (parent || null) && folder.id !== target.item.id).map(({ id, name }) => ({ id, label: name }))
    : entries.filter((entry) => entry.folderId === (parent || null) && entry.id !== target.item.id).map(({ id, title }) => ({ id, label: title }));
  return (
    <form className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm" onSubmit={async (event) => {
      event.preventDefault();
      setPending(true);
      setError("");
      try {
        await onSubmit(elsewhere ? { parentId: null, projectId } : { parentId: parent || null, beforeId: before || undefined });
        onClose();
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "移動できませんでした。");
      } finally {
        setPending(false);
      }
    }}>
      <strong>「{target.kind === "folders" ? target.item.name : target.item.title}」の移動・並び替え</strong>
      {projects.length > 1 && <label className="grid gap-1">プロジェクト
        <select value={projectId} onChange={(event) => setProjectId(event.target.value)} disabled={pending}
          className="min-w-0 rounded border border-slate-300 p-1">
          {projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>}
      {elsewhere ? <p className="text-slate-600">移動先のプロジェクトの一番上に置きます。{target.kind === "folders" && "中のフォルダと文書も一緒に移ります。"}</p> : <>
      <label className="grid gap-1">移動先
        <select value={parent} onChange={(event) => { setParent(event.target.value); setBefore(""); }}
          className="min-w-0 rounded border border-slate-300 p-1" disabled={pending}>
          <option value="">{project.name}（一番上）</option>
          {destinations.map((folder) => <option value={folder.id} key={folder.id}>
            {getFolderTrail(folders, folder.id).map(({ name }) => name).join(" / ")}
          </option>)}
        </select>
      </label>
      <label className="grid gap-1">位置
        <select value={before} onChange={(event) => setBefore(event.target.value)}
          disabled={pending} className="min-w-0 rounded border border-slate-300 p-1">
          <option value="">末尾</option>
          {siblings.map(({ id, label }) => <option key={id} value={id}>「{label}」の前</option>)}
        </select>
      </label>
      </>}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex gap-2">
        <button disabled={pending} className="rounded bg-violet-700 px-3 py-1 text-white">適用</button>
        <button type="button" disabled={pending} onClick={onClose} className="rounded border border-slate-300 px-3 py-1">キャンセル</button>
      </div>
    </form>
  );
}
