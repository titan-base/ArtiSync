"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "@/lib/ideas";
import { buildAuthorMap, connectedMembers, type IdeaMember } from "../authors";
import { descendants, expandDestination, moveItem, type Drop } from "../files";
import { setDetailsOpen, useDetailsOpen } from "../hooks/use-details";
import { useUnsavedInput } from "../hooks/use-save";
import { useBoardSync } from "../hooks/use-board-sync";
import { IdeaConflict } from "./idea-conflict";
import { ideasPath } from "../paths";
import { Canvas, type CanvasHandle } from "./canvas";
import { Popup, useDialog } from "./dialog";
import "./ideas.css";

type Props = {
  workspace: { slug: string; name: string; kind: "personal" | "team" };
  project: { id: string; name: string; files: Item[]; revision?: number; authorColors?: Record<string, number> };
  currentUser: IdeaMember;
  members?: readonly IdeaMember[];
  initial?: string;
  canEdit?: boolean;
  projectTabs?: React.ReactNode;
  onNavigate?: (href: string) => void;
};

export function IdeaAccessDenied() {
  return <main className="ideas items-center justify-center p-6">
    <section className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h1 role="alert" className="mb-4 text-lg font-semibold">このボードを閲覧する権限がありません</h1>
      <Link href="/" className="text-teal-800 underline">ダッシュボードへ戻る</Link>
    </section>
  </main>;
}

export function guardIdeaNavigation(event: React.MouseEvent<HTMLElement>, unsaved: boolean,
  show: ReturnType<typeof useDialog>["show"], navigate?: Props["onNavigate"]) {
  if (!unsaved || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey) return;
  const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
  if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || url.href === location.href) return;
  const href = url.pathname + url.search + url.hash;
  event.preventDefault();
  show({
    title: "未保存の変更や未適用の入力があります。破棄して移動しますか？",
    action: "破棄して移動", danger: true,
    submit: () => navigate ? navigate(href) : location.assign(href),
  });
}

export function Workspace({ workspace, project, currentUser, members, initial, canEdit = true, projectTabs, onNavigate }: Props) {
  const [active, setActive] = useState(initial);
  const [folder, setFolder] = useState<string | null | undefined>();
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [sidebar, setSidebar] = useState(true);
  const detailsOpen = useDetailsOpen();
  const canvas = useRef<CanvasHandle>(null);
  const [draftDirty, setDirty] = useState(false);
  const [quickDirty, setQuickDirty] = useState(false);
  const dirty = draftDirty || quickDirty;
  useUnsavedInput(dirty);
  const [menu, setMenu] = useState<{ item: Item; x: number; y: number }>();
  const [memberMenu, setMemberMenu] = useState<{ x: number; y: number }>();
  const [drag, setDrag] = useState<string>();
  const [drop, setDrop] = useState<Drop>();
  const { show, dialog } = useDialog();
  const { files, session, pending, status, boardRemoved, checking, offline, loading, changing, denied, hidden, conflict, participants, colors } =
    useBoardSync(workspace.slug, project, active, canEdit);
  const visible = files.filter(f => !f.deleted);
  const board = visible.find(f => f.id === active && f.kind === "board");
  const waiting = board?.kind === "board" && !("revision" in board) && !board.nodes.length;
  const busy = loading || offline || changing || !!checking || waiting;
  const editable = canEdit && !denied && !busy;
  const destination = folder === undefined ? board?.parent ?? null : visible.some(f => f.id === folder) ? folder : null;
  const base = ideasPath(workspace.slug, project.id);
  const workspaceHref = "/w/" + encodeURIComponent(workspace.slug);
  const projectHref = workspaceHref + "/p/" + project.id;
  const historyIndex = useRef(0);
  const participantList = useMemo(() => members ?? [currentUser], [members, currentUser]);
  const connected = useMemo(() => participants ? connectedMembers(participantList, participants) :
    project.authorColors ? [] : participantList, [participants, participantList, project.authorColors]);
  const authors = useMemo(() => buildAuthorMap([...participantList, ...connected], files, currentUser, colors),
    [participantList, connected, files, currentUser, colors]);
  const editors = new Map<string, string>();
  for (const p of participants ?? []) {
    if (!p.editingNodeId || p.userId === currentUser.id) continue;
    const name = authors.get(p.userId)?.name ?? "メンバー";
    editors.set(p.editingNodeId, [editors.get(p.editingNodeId), name].filter(Boolean).join("、"));
  }
  const conflicted = files.find(f => f.id === conflict?.boardId);
  const folders = visible.filter(f => f.kind === "folder").map(f => {
    let name = f.name;
    let parent = f.parent;
    while (parent) {
      const ancestor = visible.find(x => x.id === parent);
      if (!ancestor) break;
      name = ancestor.name + " / " + name;
      parent = ancestor.parent;
    }
    return { id: f.id, name };
  });

  useEffect(() => {
    historyIndex.current = history.state?.ideaIndex ?? 0;
  }, []);

  useEffect(() => {
    if (!active) return;
    const unsubscribe = session.subscribe(() => {
      if (session.snapshot().boardRemoved !== active) return;
      unsubscribe();
      history.replaceState({ ...history.state, ideaIndex: historyIndex.current }, "", base);
      setActive(undefined);
      setFolder(undefined);
      setDirty(false);
      setMemberMenu(undefined);
      setMenu(undefined);
      show(undefined);
    });
    return unsubscribe;
  }, [active, base, session, show]);

  useEffect(() => {
    function navigate(event: PopStateEvent) {
      const path = location.pathname;
      if (path !== base && !path.startsWith(base + "/boards/")) return;
      const index = event.state?.ideaIndex ?? 0;
      const requested = path.split("/boards/")[1];
      const id = files.find(f => f.id === requested && f.kind === "board" && !f.deleted)?.id;
      function accept() {
        historyIndex.current = index;
        if (requested && !id) history.replaceState({ ...history.state, ideaIndex: index }, "", base);
        setActive(id);
        setFolder(undefined);
        setDirty(false);
      }
      if (id !== active && dirty) {
        show({ title: "未適用の入力を破棄しますか？", action: "破棄する", danger: true,
          submit: accept, cancel: () => {
            const delta = historyIndex.current - index;
            if (delta) history.go(delta);
            else history.replaceState({ ...history.state, ideaIndex: index }, "", base + (active ? "/boards/" + active : ""));
          } });
      } else if (id !== active || requested !== id) accept();
      else historyIndex.current = index;
    }
    window.addEventListener("popstate", navigate);
    return () => {
      window.removeEventListener("popstate", navigate);
    };
  }, [active, base, dirty, files, show]);

  function open(id?: string, replace = false) {
    setFolder(undefined);
    if (active === id) return;
    setDirty(false);
    setActive(id);
    const url = base + (id ? "/boards/" + id : "");
    if (replace) history.replaceState({ ...history.state, ideaIndex: historyIndex.current }, "", url);
    else history.pushState({ ...history.state, ideaIndex: ++historyIndex.current }, "", url);
  }

  function discardThen(action: () => void) {
    if (!dirty) return action();
    show({ title: "未適用の入力を破棄しますか？", action: "破棄する", danger: true, submit: action });
  }

  function create(kind: Item["kind"]) {
    show({ title: kind === "board" ? "ボードを作成" : "フォルダを作成",
      field: "name", folders, parent: destination, action: "作成", submit(name, parent) {
        const id = crypto.randomUUID();
        const add = async () => {
          if (!await session.change({ action: "create", kind, id, name, parent })) return;
          setCollapsed(previous => expandDestination(visible, previous, parent));
          if (kind === "board") open(id);
        };
        if (kind === "board") discardThen(add);
        else add();
      } });
  }

  function remove(item: Item) {
    const ids = descendants(visible, item.id);
    const count = visible.filter(f => ids.has(f.id) && f.kind === "board").length;
    const closing = active && ids.has(active);
    show({ title: "削除しますか？", danger: true, action: "削除する",
      message: item.name + "（ボード " + count + " 件）" + (dirty && closing ? "の未適用の入力も破棄されます。" : ""),
      async submit() {
        if (!await session.change({ action: "delete", id: item.id, kind: item.kind, expectedIds: [...ids] })) return;
        if (closing) open(undefined, true);
        if (folder && ids.has(folder)) setFolder(undefined);
      } });
  }

  async function move(id: string, parent: string | null, target?: Drop) {
    const next = moveItem(files, id, parent, target);
    if (next === files) return;
    const position = next.findIndex(f => f.id === id);
    if (await session.change({ action: "patch", kind: next[position].kind, id, parent, position })) {
      setCollapsed(previous => expandDestination(visible, previous, parent));
    }
  }

  function dropTarget(item?: Item) {
    function locate(e: React.DragEvent): Drop {
      if (!item) return { id: "", zone: "end" };
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientY - rect.top) / rect.height;
      return { id: item.id, zone: item.kind === "folder" && ratio > .25 && ratio < .75 ?
        "inside" : ratio < .5 ? "before" : "after" };
    }
    return {
      "data-drop": drop?.id === (item?.id ?? "") ? drop?.zone : undefined,
      onDragOver(e: React.DragEvent) {
        if (!editable || !drag || (item && descendants(visible, drag).has(item.id))) return;
        e.preventDefault();
        setDrop(locate(e));
      },
      onDragLeave(e: React.DragEvent) {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDrop(undefined);
      },
      onDrop(e: React.DragEvent) {
        e.preventDefault();
        if (!editable || !drag) return;
        const target = locate(e);
        move(drag, item ? target.zone === "inside" ? item.id : item.parent : null, target);
        setDrag(undefined);
        setDrop(undefined);
      },
    };
  }

  function rows(parent: string | null): React.ReactNode {
    return visible.filter(f => f.parent === parent).map(f => {
      const closed = collapsed.includes(f.id);
      return <div key={f.id}>
        <div {...dropTarget(f)} className={"file " + (active === f.id ? "current" :
          destination === f.id && editable ? "destination" : "")}>
          {editable && <span draggable className="grip" title="ドラッグして移動"
            onDragStart={e => {
              e.dataTransfer.setData("text/plain", f.id);
              e.dataTransfer.effectAllowed = "move";
              setDrag(f.id);
            }} onDragEnd={() => { setDrag(undefined); setDrop(undefined); }}>⋮⋮</span>}
          {f.kind === "folder" && <button aria-expanded={!closed} onClick={() => setCollapsed(closed ?
            collapsed.filter(id => id !== f.id) : [...collapsed, f.id])}>{closed ? "▸" : "▾"}</button>}
          <button className="min-w-0 flex-1 truncate text-left" title={f.name}
            aria-current={active === f.id ? "page" : undefined}
            onClick={() => {
              if (f.kind === "folder") {
                setFolder(f.id);
                setCollapsed(collapsed.filter(id => id !== f.id));
              } else if (active === f.id) setFolder(undefined);
              else discardThen(() => open(f.id));
            }}>{f.kind === "board" ? "◇ " : ""}{f.name}</button>
          {editable && <button aria-label={f.name + " の操作"} onClick={e => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ item: f, x: rect.left, y: rect.bottom });
          }}>…</button>}
        </div>
        {f.kind === "folder" && !closed && <div className="ml-3 border-l border-slate-200 pl-1">{rows(f.id)}</div>}
      </div>;
    });
  }

  if (hidden) return <IdeaAccessDenied />;
  return <main className="ideas">
    <header onClickCapture={event => guardIdeaNavigation(event, dirty || pending, show, onNavigate)}>
      <button onClick={() => setSidebar(!sidebar)} aria-label="サイドバー">☰</button>
      <a href={workspaceHref} className="truncate font-semibold">{workspace.name}</a>
      <span aria-hidden>/</span>
      <a href={projectHref} className="truncate">{project.name}</a>
      {board && <><span aria-hidden>/</span><strong className="truncate">{board.name}</strong></>}
      {projectTabs && <div className="project-tabs-slot">{projectTabs}</div>}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {workspace.kind === "team" ? board && connected.length > 0 && (
          <button type="button" onClick={e => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMemberMenu({ x: rect.left, y: rect.bottom });
          }}>メンバー {connected.length}人</button>
        ) : (
          <small>本人のみ</small>
        )}
        {(!canEdit || denied) && <small className="readonly-badge">閲覧のみ</small>}
        {offline ? <span role="alert">接続が切れました。再接続中です</span> :
          boardRemoved ? <span role="status">開いていたボードは削除されました</span> :
          canEdit && <span role="status">{dirty && "未適用 · "}{loading ? "同期中" : status}</span>}
        {editable && <button onClick={() => dirty ? show({ title: "先に入力を適用してください" }) : session.flush()}>
          保存
        </button>}
        <button aria-expanded={detailsOpen} aria-controls="idea-details"
          onClick={() => {
            if (detailsOpen && canvas.current) canvas.current.collapseDetails();
            else setDetailsOpen(!detailsOpen);
          }}>
          {detailsOpen ? "詳細をたたむ ›" : "‹ 詳細を開く"}
        </button>
      </div>
    </header>
    <div className="flex min-h-0 flex-1">
      {sidebar && <aside className="file-tree">
        <button className={"font-bold " + (editable && destination === null ? "destination" : "")}
          onClick={() => setFolder(null)}>アイデア直下</button>
        {editable && <>
          <p className="my-2 truncate text-xs text-teal-800">作成先 · {folders.find(f => f.id === destination)?.name ?? "アイデア直下"}</p>
          <div className="my-3 flex gap-1">
            <button onClick={() => create("folder")}>＋ フォルダ</button>
            <button className="primary" onClick={() => create("board")}>＋ ボード</button>
          </div>
        </>}
        {rows(null)}
        {drag && <div className="drop-end" {...dropTarget()}>直下の末尾へ移動</div>}
      </aside>}
      {board?.kind === "board" && !waiting ? <Canvas ref={canvas} key={board.id} board={board}
        currentUser={currentUser} authors={authors} isTeam={workspace.kind === "team"}
        canEdit={editable} setDirty={setDirty} setQuickDirty={setQuickDirty} detailsOpen={detailsOpen}
        editors={editors} conflictOpen={!!conflict} canResolve={canEdit && !denied} busy={busy} presence={workspace.kind === "team" ? session.presence : undefined}
        change={(next, ungroup) => session.commit(board, next, ungroup)} /> :
        <section className="flex min-h-0 min-w-0 flex-1">
          <div className="canvas-layout flex min-h-0 flex-1">
            <div role="status" className="m-auto p-6">{waiting ? "ボードを読み込んでいます" : visible.some(f => f.kind === "board") ?
              "左側からボードを選択してください" : editable ? "「＋ ボード」から最初のボードを作成してください" : "まだボードがありません"}</div>
            {detailsOpen && <aside id="idea-details" className="details">
              <strong>アイデアの詳細</strong>
              <p className="mt-4 text-slate-500">ボードを開いてアイデアを選択してください。</p>
            </aside>}
          </div>
        </section>}
    </div>
    {editable && menu && <Popup x={menu.x} y={menu.y} close={() => setMenu(undefined)}>
      <button onClick={() => show({ title: "名前を変更", field: "name", value: menu.item.name,
        action: "変更", submit: name => session.change({ action: "patch", kind: menu.item.kind, id: menu.item.id, name }) })}>名前を変更</button>
      <button onClick={() => {
        const excluded = descendants(visible, menu.item.id);
        show({ title: "移動", message: menu.item.name, action: "移動", parent: menu.item.parent,
          folders: folders.filter(f => !excluded.has(f.id)), submit: (_, parent) => move(menu.item.id, parent) });
      }}>移動</button>
      <button className="text-red-700" onClick={() => remove(menu.item)}>削除</button>
    </Popup>}
    {memberMenu && board && connected.length > 0 && <Popup x={memberMenu.x} y={memberMenu.y} close={() => setMemberMenu(undefined)}>
      <div className="member-list">
        <strong className="px-2 py-1 text-xs text-slate-500">提案者の色とメンバー</strong>
        {connected.map((member) => {
          const info = authors.get(member.id);
          return <div key={member.id} className="member-row">
            <span aria-hidden className="author-dot" style={{ backgroundColor: info?.color.dot }} />
            <span className="truncate">{member.name}{member.id === currentUser.id ? "（自分）" : ""}</span>
          </div>;
        })}
      </div>
    </Popup>}
    {conflict && <IdeaConflict {...conflict} board={conflicted?.kind === "board" ? conflicted : undefined}
      canEdit={canEdit && !denied} busy={busy} resolve={session.resolve} />}
    {dialog}
  </main>;
}
