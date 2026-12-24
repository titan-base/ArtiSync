export type Pane = "left" | "right";

export type PaneTabs = {
  activeId?: string;
  ids: string[];
  pinned: string[];
  readingIds: string[];
};

export const emptyTabs: PaneTabs = { ids: [], pinned: [], readingIds: [] };

function membership(ids: string[], id: string, include: boolean) {
  if (ids.includes(id) === include) return ids;
  return include ? [...ids, id] : ids.filter((item) => item !== id);
}

export function selectTab(tabs: PaneTabs, activeId?: string): PaneTabs {
  return { ...tabs, activeId, ids: activeId ? membership(tabs.ids, activeId, true) : tabs.ids };
}

export function togglePin(tabs: PaneTabs, id: string): PaneTabs {
  return { ...tabs, pinned: membership(tabs.pinned, id, !tabs.pinned.includes(id)) };
}

export function setReading(tabs: PaneTabs, id: string, reading: boolean): PaneTabs {
  return { ...tabs, readingIds: membership(tabs.readingIds, id, reading) };
}

export function moveTab(tabs: PaneTabs, id: string, direction: -1 | 1, visible = tabs.ids): PaneTabs {
  const index = visible.indexOf(id);
  const neighbor = visible[index + direction];
  if (index < 0 || !neighbor) return tabs;
  return { ...tabs, ids: tabs.ids.map((item) => item === id ? neighbor : item === neighbor ? id : item) };
}

// 個別に閉じる場合は右隣、なければ左隣を選ぶ。visible にないタブは選ばない。
export function closeTabs(tabs: PaneTabs, id?: string, visible = tabs.ids): PaneTabs {
  const closing = new Set(id === undefined ? visible.filter((item) => !tabs.pinned.includes(item)) : [id]);
  const keep = (item: string) => !closing.has(item);
  let activeId = tabs.activeId;
  if (activeId && closing.has(activeId)) {
    const index = visible.indexOf(activeId);
    activeId = id === undefined ? visible.find(keep) : index >= 0 ? visible[index + 1] ?? visible[index - 1] : undefined;
  }
  return {
    activeId,
    ids: tabs.ids.filter(keep),
    pinned: tabs.pinned.filter(keep),
    readingIds: tabs.readingIds.filter(keep),
  };
}

export function removeDocument(panes: Record<Pane, PaneTabs>, id: string, visible?: Partial<Record<Pane, string[]>>) {
  return {
    left: closeTabs(panes.left, id, visible?.left),
    right: closeTabs(panes.right, id, visible?.right),
  };
}

export function selectInPane(panes: Record<Pane, PaneTabs>, pane: Pane, id?: string) {
  return { ...panes, [pane]: selectTab(panes[pane], id) };
}
