import type { DragEvent, ReactNode } from "react";
import type { DocumentPlacement } from "@/server/domain/documents/documents";
import type { PlacementTarget } from "./document-placement-form";

const dragType = "application/x-artisync-document-placement";
export type PlaceDocument = (kind: PlacementTarget["kind"], id: string, placement: DocumentPlacement) => void;

export function DocumentTreePlacement({ kind, id, parentId, onDropPlacement, disabled, children }: {
  kind: PlacementTarget["kind"];
  // null はプロジェクトの一番上。
  id: string | null;
  parentId: string | null;
  onDropPlacement: PlaceDocument;
  disabled?: boolean;
  children: ReactNode;
}) {
  const root = id === null;
  if (disabled) return <div>{children}</div>;

  function destination(event: DragEvent) {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    return root || kind === "folders" && event.clientY > top + height / 3 ? "inside" : "before";
  }
  return (
    <div draggable={!root}
      className="rounded data-[drop=before]:shadow-[inset_0_2px_#7c3aed] data-[drop=inside]:bg-violet-100"
      onDragStart={(event) => {
        if (root) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(dragType, `${kind}:${id}`);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        event.currentTarget.dataset.drop = destination(event);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          delete event.currentTarget.dataset.drop;
        }
      }}
      onDrop={(event) => {
        delete event.currentTarget.dataset.drop;
        const [sourceKind, sourceId] = event.dataTransfer.getData(dragType).split(":");
        if ((sourceKind !== "folders" && sourceKind !== "entries") || !sourceId) return;
        event.preventDefault();
        if (sourceId === id) return;
        if (destination(event) === "inside") onDropPlacement(sourceKind, sourceId, { parentId: id });
        else if (sourceKind === kind) onDropPlacement(kind, sourceId, { parentId, beforeId: id ?? undefined });
      }}
    >{children}</div>
  );
}
