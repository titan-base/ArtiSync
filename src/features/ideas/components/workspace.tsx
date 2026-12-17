"use client";

import { useEffect, useRef, useState } from "react";
import { tree, maxProjectBytes, type Item } from "@/lib/ideas";
import type { Project } from "@/server/domain/ideas/projects";
import { descendants, expandDestination, moveItem, type Drop } from "../files";
import { ideasPath } from "../paths";
import { Canvas, type CanvasHandle } from "./canvas";
import { Popup, useDialog } from "./dialog";
import { useSave } from "./use-save";
import { setDetailsOpen, useDetailsOpen } from "./use-details";
import "./ideas.css";

type Props = {
  project: Project; author: string; initial?: string; workspaceSlug: string; canEdit?: boolean;
};

export function Workspace({ project, author, initial, workspaceSlug, canEdit = true }: Props) {
  const [files, setFiles] = useState(project.files);
  const [active, setActive] = useState(initial);
  const [folder, setFolder] = useState<string | null | undefined>();
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [sidebar, setSidebar] = useState(true);
  const detailsOpen = useDetailsOpen();
  const canvas = useRef<CanvasHandle>(null);
  const [dirty, setDirty] = useState(false);
  const [menu, setMenu] = useState<{ item: Item; x: number; y: number }>();
  const [drag, setDrag] = useState<string>();
  const [drop, setDrop] = useState<Drop>();
  const { show, dialog } = useDialog();
  const { enqueue, status, flush, conflict } = useSave(project.id, project.revision);
  const editable = canEdit && !conflict;
  const visible = files.filter(f => !f.deleted);
  const board = visible.find(f => f.id === active && f.kind === "board");
  const destination = folder === undefined ? board?.parent ?? null : folder;
  const base = ideasPath(project.id, workspaceSlug);
  const historyIndex = useRef(0);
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
    function warn(e: BeforeUnloadEvent) {
      if (dirty) e.preventDefault();
    }
    window.addEventListener("popstate", navigate);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("popstate", navigate);
      window.removeEventListener("beforeunload", warn);
    };
  }, [active, base, dirty, files, show]);

  function save(next: Item[], debounce = false) {
    if (!editable || next === files) return false;
    const parsed = tree.safeParse(next);
    if (!parsed.success || new Blob([JSON.stringify({ files: parsed.data,
      revision: 2147483646, operation: "0".repeat(36) })]).size > maxProjectBytes) {
      show({ title: "保存できません", message: "件数または容量の上限（2 MiB）を超えています。内容を減らしてください。" });
      return false;
    }
    setFiles(parsed.data);
    enqueue(parsed.data, debounce);
    return true;
  }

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
        const file = { id: crypto.randomUUID(), parent, name, deleted: false };
        const add = () => {
          if (!save([...files, kind === "folder" ? { ...file, kind } :
            { ...file, kind, nodes: [], edges: [], groups: [] }])) return;
          setCollapsed(previous => expandDestination(visible, previous, parent));
          if (kind === "board") open(file.id);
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
      submit() {
        if (!save(files.map(f => ids.has(f.id) ? { ...f, deleted: true } : f))) return;
        if (closing) open(undefined, true);
        if (folder && ids.has(folder)) setFolder(undefined);
      } });
  }

  function move(id: string, parent: string | null, target?: Drop) {
    if (save(moveItem(files, id, parent, target))) {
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

  return <main className="ideas">
    <header>
      <button onClick={() => setSidebar(!sidebar)} aria-label="サイドバー">☰</button>
      <a href="/projects">個人プロジェクト</a> / <span className="truncate">{project.name}</span>
      <strong className="mx-auto truncate">{board?.name}</strong>
      <small>{canEdit ? "本人のみ" : "閲覧のみ"}</small>
      {canEdit && <span role="status">{dirty && "未適用 · "}{status}</span>}
      {conflict && <button className="primary" onClick={() => location.reload()}>再読み込み</button>}
      {editable && <button onClick={() => dirty ? show({ title: "先に入力を適用してください" }) : flush()}>
        {status.startsWith("未保存") ? "再試行" : "保存"}
      </button>}
      <button aria-expanded={detailsOpen} aria-controls="idea-details"
        onClick={() => {
          if (detailsOpen && canvas.current) canvas.current.collapseDetails();
          else setDetailsOpen(!detailsOpen);
        }}>
        {detailsOpen ? "詳細をたたむ ›" : "‹ 詳細を開く"}
      </button>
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
      {board?.kind === "board" ? <Canvas ref={canvas} key={board.id} board={board} author={author}
        canEdit={editable} setDirty={setDirty} detailsOpen={detailsOpen}
        change={(next, debounce) => save(files.map(f => f.id === next.id ? next : f), debounce)} /> :
        <section className="flex min-h-0 min-w-0 flex-1">
          <div className="canvas-layout flex min-h-0 flex-1">
            <div className="m-auto p-6">{visible.some(f => f.kind === "board") ?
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
        action: "変更", submit: name => save(files.map(x => x.id === menu.item.id ? { ...x, name } : x)) })}>名前を変更</button>
      <button onClick={() => {
        const excluded = descendants(visible, menu.item.id);
        show({ title: "移動", message: menu.item.name, action: "移動", parent: menu.item.parent,
          folders: folders.filter(f => !excluded.has(f.id)), submit: (_, parent) => move(menu.item.id, parent) });
      }}>移動</button>
      <button className="text-red-700" onClick={() => remove(menu.item)}>削除</button>
    </Popup>}
    {dialog}
  </main>;
}
