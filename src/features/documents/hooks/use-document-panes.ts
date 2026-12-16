import { useState } from "react";
import { emptyTabs, selectInPane } from "../navigation/document-pane-state";

export function useDocumentPanes(leftId?: string) {
  const [panes, setPanes] = useState(() => selectInPane({ left: emptyTabs, right: emptyTabs }, "left", leftId));
  // Closing a tab can render before Next.js commits the new URL.
  const [syncedLeftId, setSyncedLeftId] = useState(leftId);
  if (syncedLeftId !== leftId) {
    setSyncedLeftId(leftId);
    setPanes(selectInPane(panes, "left", leftId));
  }
  return [panes, setPanes] as const;
}
