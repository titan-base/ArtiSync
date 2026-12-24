import { useEffect, useState, useSyncExternalStore } from "react";
import type { Item } from "@/lib/ideas";
import { BoardSession } from "../board-session";
import { ideasApiPath } from "../paths";

export function useBoardSync(slug: string, project: { id: string; files: Item[]; authorColors?: Record<string, number> },
  active: string | undefined, canEdit: boolean) {
  const [session] = useState(() => new BoardSession(ideasApiPath(slug, project.id), project.files, project.authorColors ?? {}, active));
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => session.start(active, canEdit), [session, active, canEdit]);
  return { ...state, session };
}
