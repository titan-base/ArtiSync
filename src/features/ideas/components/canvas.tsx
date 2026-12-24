import { IdeaConflict } from "./idea-conflict";
import { Fragment, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ReactFlow, Background, Handle, Position, ConnectionMode, MarkerType,
  type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { resolveAuthor, type AuthorInfo, type IdeaMember } from "../authors";
import { connect, linked } from "../connections";
import { groupFrames, groupHierarchy, groupSelection, moveMembers, pruneGroups, separateGroups, ungroup } from "../groups";
import { setDetailsOpen } from "../hooks/use-details";
import { Popup, useDialog } from "./dialog";
import { width, cardHeight, nextPosition, revealCard } from "../placement";
import { connectionSide, idea, type Idea, type Board } from "@/lib/ideas";

const arrow = { type: MarkerType.ArrowClosed, width: 16, height: 16 };

export type CanvasHandle = { collapseDetails: () => void };
type Props = {
  ref?: React.Ref<CanvasHandle>;
  board: Board;
  currentUser: IdeaMember;
  authors: ReadonlyMap<string, AuthorInfo>;
  isTeam?: boolean;
  canEdit?: boolean;
  detailsOpen?: boolean;
  conflictOpen?: boolean;
  canResolve?: boolean;
  busy?: boolean;
  editors?: Map<string, string>;
  presence?: (node: string | null) => void;
  change: (b: Board, ungroup?: string) => boolean;
  setQuickDirty?: (dirty: boolean) => void;
  setDirty: (v: boolean) => void;
};
type Point = { x: number; y: number };
type Mode = "title" | "body" | "details";
type CardNode = Node<{ content: React.ReactNode }, "card">;

function Card({ data }: NodeProps<CardNode>) {
  return data.content;
}
const nodeTypes = { card: Card };
const inlineWidth = 304;

// React Flow の初回計測でノードの visibility が切り替わった直後にフォーカスする。
function focusNewTitle(input: HTMLInputElement | null) {
  if (!input) return;
  const node = input.closest(".react-flow__node");
  const observer = new MutationObserver(focus);
  function stop() {
    observer.disconnect();
    document.removeEventListener("pointerdown", stop, true);
  }
  function focus() {
    if (!input?.isConnected) return stop();
    input.focus({ preventScroll: true });
    if (document.activeElement === input) stop();
  }
  if (node) observer.observe(node, { attributes: true, attributeFilter: ["style"] });
  document.addEventListener("pointerdown", stop, true);
  focus();
  return stop;
}

export function Canvas({ ref, board, editors, presence, conflictOpen, canResolve, busy, currentUser, authors, isTeam = false, change, setDirty, setQuickDirty, canEdit = true, detailsOpen = true }: Props) {
  const pane = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<CardNode> | null>(null);
  const fitted = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [selected, select] = useState<string[]>([]);
  const [line, setLine] = useState("");
  const [positions, setPositions] = useState<Record<string, Point>>({});
  const [filter, setFilter] = useState("");
  const [quick, setQuick] = useState("");
  const quickDirty = !!quick.trim();
  useEffect(() => {
    setQuickDirty?.(quickDirty);
    return () => setQuickDirty?.(false);
  }, [quickDirty, setQuickDirty]);
  const [editing, edit] = useState<Idea>();
  const [mode, setMode] = useState<Mode>("details");
  const [target, setTarget] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<{ node: Idea; x: number; y: number }>();
  const [zoom, setZoom] = useState(100);
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [focusCategory, setFocusCategory] = useState(false);
  const { show, dialog } = useDialog();
  const section = useRef<HTMLElement>(null);
  const { groups, edges, nodes } = board;
  useEffect(() => {
    if (!ready || !nodes.length || fitted.current === board.id || !flow.current) return;
    const frame = requestAnimationFrame(() => {
      if (!flow.current || fitted.current === board.id) return;
      fitted.current = board.id;
      void flow.current.fitView({ maxZoom: 1 });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, board.id, nodes.length]);
  const categoryListId = useId();
  const hierarchy = useMemo(() => groupHierarchy(groups), [groups]);
  const categories = Array.from(new Set(nodes.map(n => n.category || "未分類")));
  const chosen = nodes.filter(n => selected.includes(n.id));
  // 詳細を開いただけならドラッグや複数選択を許可し、移動後の座標も追従させる。
  const draft = editing ?? (selected.length === 1 ? chosen[0] : undefined);
  const current = nodes.find(n => n.id === draft?.id);

  function hasChanges(value: Idea, link: string) {
    if (!current) return Boolean(value.title || value.body || value.category || value.group || link);
    return !!link || value.title !== current.title || value.body !== current.body ||
      value.category !== current.category || value.group !== current.group;
  }
  const dragVersions = useRef<Map<string, number | undefined> | null>(null);
  const editingId = editing && current ? editing.id : null;
  useEffect(() => {
    if (editingId && canEdit && presence) {
      presence(editingId);
      return () => presence(null);
    }
  }, [editingId, canEdit, presence]);
  const deleted = !!draft?.version && !current;
  const modified = !!draft && hasChanges(draft, target);
  const quickTitle = idea.shape.title.safeParse(quick);
  function commit(next: Board, removedGroup?: string) {
    if (!canEdit) return false;
    // 空のボードへの最初の手入力では、追加位置に合わせた現在の表示を維持する。
    if (!nodes.length && next.nodes.length) fitted.current = board.id;
    const clean = pruneGroups(next);
    const changed = new Set<string>();
    const existing = new Set(groups.map(g => g.id));
    for (const group of clean.groups) if (!existing.has(group.id)) changed.add(group.id);
    const previous = new Map(nodes.map(n => [n.id, n]));
    for (const n of clean.nodes) {
      const old = previous.get(n.id);
      if (n.group && (!old || n.x !== old.x || n.y !== old.y || n.group !== old.group ||
          n.title !== old.title || n.body !== old.body || n.category !== old.category)) changed.add(n.group);
    }
    if (!changed.size) return change(clean, removedGroup);
    return change(separateGroups(clean, n => {
      const old = previous.get(n.id);
      return old && old.title === n.title && old.body === n.body && old.category === n.category
        ? sizes[n.id]?.height ?? cardHeight(n) : cardHeight(n);
    }, changed), removedGroup);
  }

  function close() {
    if (draft && !current) select([]);
    setMode("details");
    setFocusCategory(false);
    edit(undefined);
    setDirty(false);
    setTarget("");
    setErrors({});
  }

  function discardThen(action: () => void) {
    if (!modified) return action();
    show({ title: "未適用の入力を破棄しますか？", danger: true, action: "破棄する", submit: action });
  }

  useImperativeHandle(ref, () => ({
    collapseDetails() {
      if (mode !== "details" || !editing) return setDetailsOpen(false);
      discardThen(() => {
        close();
        setDetailsOpen(false);
      });
    },
  }));

  function updateDraft(next: Idea, nextTarget = target) {
    if (!canEdit) return;
    const dirty = hasChanges(next, nextTarget);
    edit(mode === "details" && !dirty ? undefined : next);
    setTarget(nextTarget);
    setDirty(dirty);
    setErrors({});
  }

  function begin(n: Idea, kind: Mode, category = false) {
    if (!canEdit && kind !== "details") return;
    if (kind === "details") {
      setDetailsOpen(true);
      if (category) requestAnimationFrame(() => section.current?.querySelector<HTMLInputElement>('[name="category"]')?.focus());
    }
    if (draft?.id === n.id) {
      setMode(kind);
      setFocusCategory(category);
      if (kind !== "details") edit(draft);
      return;
    }
    discardThen(() => {
      close();
      select([n.id]);
      setMode(kind);
      setFocusCategory(category);
      if (kind !== "details") edit(n);
    });
  }

  function add(title = "", point?: Point) {
    if (!canEdit) return;
    const rect = pane.current?.getBoundingClientRect();
    const api = flow.current;
    if (!rect || !api) return;
    let pos = point;
    if (!pos) {
      const start = api.screenToFlowPosition({ x: rect.left + 16, y: rect.top + 16 });
      const controls = pane.current?.querySelector(".zoom-bar")?.getBoundingClientRect();
      const end = api.screenToFlowPosition({
        x: rect.right - 16, y: Math.min(rect.bottom - 100, (controls?.top ?? rect.bottom) - 12),
      });
      const placement = nextPosition(nodes.map(n => ({ ...n, measuredHeight: sizes[n.id]?.height })), start, end, title, title ? Math.random : undefined);
      pos = placement.point;
      if (placement.pan) {
        const zoom = api.getZoom();
        void api.setCenter(pos.x + width / 2, pos.y + cardHeight({ title }) / 2 + 42 / zoom, { zoom });
      }
    }
    const n: Idea = { ...pos, id: crypto.randomUUID(), authorId: currentUser.id, title, body: "", category: "", group: null };
    setFilter("");
    if (!title) return begin(n, "title");
    if (commit({ ...board, nodes: [...nodes, n] })) setQuick("");
  }

  function handleDirectKey(e: React.KeyboardEvent<HTMLElement>) {
    e.stopPropagation();
    if (!draft || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") return discardThen(close);
    const field = e.target;
    if (e.key !== "Enter" || !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
    if (field.name === "category" && !e.ctrlKey && !e.metaKey) return;
    if (field.name === "body" && e.shiftKey) return;
    e.preventDefault();
    if (e.repeat || !canEdit) return;
    if (field.name === "title" && !e.ctrlKey && !e.metaKey) {
      const title = idea.shape.title.safeParse(draft.title);
      if (!title.success) return setErrors({ title: title.error.issues[0].message });
      e.currentTarget.querySelector("textarea")?.focus();
      return;
    }
    apply();
  }

  function apply() {
    if (deleted) return;
    const parsed = idea.safeParse(draft);
    if (!parsed.success) {
      const messages: Record<string, string> = {};
      for (const issue of parsed.error.issues) messages[String(issue.path[0])] ??= issue.message;
      setErrors(messages);
      const field = '[name="' + Object.keys(messages)[0] + '"]';
      const panel = section.current?.querySelector(".details");
      const root = panel?.contains(document.activeElement) ? panel : section.current;
      root?.querySelector<HTMLElement>(field)?.focus();
      return;
    }
    const n = parsed.data;
    const next = current ? nodes.map(x => x.id === n.id ? n : x) : [...nodes, n];
    if (!modified || commit({ ...board, nodes: next, edges: target ? connect(edges, { source: n.id, target }) : edges })) close();
  }



  function remove() {
    const keep = edges.filter(e => !selected.includes(e.source) && !selected.includes(e.target));
    if (!canEdit || !chosen.length) return;
    show({ title: "アイデアを削除しますか？", action: "削除する", danger: true,
      message: chosen.map(n => n.title).join("、") + "（" + chosen.length + "件）と接続" + (edges.length - keep.length) + "本",
      submit() {
        if (commit({ ...board, edges: keep, nodes: nodes.filter(n => !selected.includes(n.id)) })) {
          select([]);
          close();
        }
      } });
  }

  function group(existing?: Board["groups"][number]) {
    show({ title: existing ? "グループ名を変更" : "グループを作成", field: "group",
      value: existing?.name, action: existing ? "変更" : "作成", submit(name) {
        if (existing) {
          commit({ ...board, groups: groups.map(g => g.id === existing.id ? { ...g, name } : g) });
          return;
        }
        const next = groupSelection(board, selected, crypto.randomUUID(), name);
        if (next && commit(next)) select([]);
      } });
  }

  function assign(node: Idea, group: string | null) {
    commit({ ...board, nodes: nodes.map(n => n.id === node.id ? { ...n, group } : n) });
  }

  const visible = (n: Idea) => !filter || (n.category || "未分類") === filter;
  const displayHeight = (n: Idea) => sizes[n.id]?.height ?? cardHeight(n);
  const frames = groupFrames(groups, nodes.filter(visible), displayHeight);
  const moving = Object.keys(positions).length > 0;
  const shown = (moving ? moveMembers(board, frames, positions) : nodes).filter(visible);
  const preview = moving ? groupFrames(groups, shown, displayHeight) : frames;
  const creating = !!draft && !current && !deleted;
  const inlineId = mode !== "details" ? editing?.id : undefined;
  const editorWidth = inlineId ? inlineWidth : width;
  const detailId = inlineId ?? (detailsOpen ? draft?.id : undefined);
  const initialSizeReady = !!inlineId && sizes[inlineId]?.width === inlineWidth;
  useEffect(() => {
    const container = pane.current;
    if (!detailId || !container) return;
    function reveal() {
      const api = flow.current;
      const node = detailId && api?.getNode(detailId);
      if (!api || !node || !container) return;
      const bounds = container.getBoundingClientRect();
      const controls = container.querySelector(".zoom-bar")?.getBoundingClientRect();
      const area = { width: bounds.width, height: (controls?.top ?? bounds.bottom) - bounds.top };
      if (area.width <= 32 || area.height <= 32) return;
      const view = api.getViewport();
      const next = revealCard(view, { ...node.position, width: editorWidth, height: node.measured?.height ?? 48 }, area);
      if (view.x !== next.x || view.y !== next.y || view.zoom !== next.zoom) void api.setViewport(next);
    }
    const frame = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(frame);
  }, [detailId, initialSizeReady, editorWidth, detailsOpen]);
  if (creating) shown.push(draft);
  const chosenGroups = groups.filter(g => selected.includes(g.id));
  const levels = new Set([...chosen.map(n => n.group), ...chosenGroups.map(g => g.parent ?? null)]);
  const additionalFields = draft && <>
    <label>分類<input name="category" autoFocus={focusCategory} readOnly={!canEdit} list={categoryListId}
      placeholder="未分類" value={draft.category} onChange={e => updateDraft({ ...draft, category: e.target.value })} />
      {errors.category && <span role="alert">{errors.category}</span>}
    </label>
    <label>グループ<select disabled={!canEdit} value={draft.group ?? ""}
      onChange={e => updateDraft({ ...draft, group: e.target.value || null })}>
      <option value="">なし</option>{hierarchy.map(({ group, path }) =>
        <option key={group.id} value={group.id}>{path}</option>)}
    </select></label>
    {canEdit &&
      <label>接続先を選択<select value={target} onChange={e => updateDraft(draft, e.target.value)}>
        <option value="">追加しない</option>{nodes.filter(n => !linked(edges, draft.id, n.id)).map(n =>
          <option key={n.id} value={n.id}>{n.title}</option>)}
      </select></label>}
  </>;
  const cards: CardNode[] = [];
  for (const { group: g, depth } of hierarchy) {
    const frame = preview.get(g.id);
    if (!frame) continue;
    const interactive = canEdit && !filter && !editing;
    cards.push({
      id: g.id, type: "card", position: { x: frame.x, y: frame.y },
      selected: selected.includes(g.id), selectable: interactive, draggable: interactive,
      ariaLabel: "グループ " + g.name, dragHandle: ".heading",
      width: frame.width, height: frame.height,
      zIndex: depth - groups.length, style: { pointerEvents: "none" }, className: "frame",
      data: { content: <div className="heading">
        <span className="min-w-0 flex-1 truncate" title={interactive ? g.name + "（Shift＋クリックで複数選択）" : g.name}>{g.name}</span>
        {canEdit && <>
          <button className="nodrag" disabled={!!editing} onClick={() => group(g)}>改名</button>
          <button className="nodrag" disabled={!!editing} onClick={() => {
            if (commit(ungroup(board, g), g.id)) select([]);
          }}>解除</button>
        </>}
      </div> },
    });
  }

  for (const n of shown) {
    const active = selected.includes(n.id);
    const inline = inlineId === n.id;
    const position = { x: n.x, y: n.y };
    const proposer = resolveAuthor(authors, n.authorId, currentUser);
    cards.push({
      id: n.id, type: "card", width: inline ? inlineWidth : width, measured: sizes[n.id], position, selected: active, zIndex: active ? 1 : 0,
      initialHeight: inline ? 400 : undefined,
      style: { backgroundColor: proposer.color.bg, borderColor: active ? undefined : proposer.color.border },
      className: "note", ariaLabel: n.title + " 提案者 " + proposer.name,
      data: { content: <div title={"提案者: " + proposer.name} className="note-content">
        {editors?.get(n.id) && <small className="absolute bottom-full left-0 rounded bg-teal-800 px-2 text-white">{editors.get(n.id)} が編集中</small>}
        {[Position.Left, Position.Right, Position.Top, Position.Bottom].map(side =>
          <Fragment key={side}>
            {canEdit && !editing && <span aria-hidden className={`connection-zone ${side}`} />}
            <Handle type="source" position={side} id={side} isConnectable={canEdit && !editing} />
          </Fragment>)}
        {inline && draft ? <div className="nodrag nowheel inline-editor" onKeyDown={handleDirectKey}>
          <input name="title" ref={creating ? focusNewTitle : undefined} autoFocus={!creating && mode === "title"} aria-label="タイトル" placeholder="タイトル"
            value={draft.title} onChange={e => updateDraft({ ...draft, title: e.target.value })} />
          {errors.title && <p role="alert">{errors.title}</p>}
          <textarea name="body" autoFocus={mode === "body"} aria-label="内容" placeholder="内容（任意）" rows={2}
            value={draft.body} onChange={e => updateDraft({ ...draft, body: e.target.value })} />
          {errors.body && <p role="alert">{errors.body}</p>}
          <small>タイトルで Enter → 内容へ。内容で Enter → 確定、Shift＋Enter → 改行</small>
          {additionalFields}
          <div className="flex justify-between">
            {canEdit && <button className="primary" onClick={apply}>{creating ? "追加" : "適用"}</button>}
            <button onClick={() => discardThen(close)}>取消</button>
          </div>
        </div> : <>
          <strong className="block break-all text-sm leading-5" onDoubleClick={() => begin(n, "title")}>{n.title || "新しいアイデア"}</strong>
          {n.body.trim() && <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-all text-xs" onDoubleClick={() => begin(n, "body")}>{n.body}</p>}
          {n.category && n.category !== "未分類" && <div className="category-pill">{n.category}</div>}
          {active && !editing && selected.length === 1 && <div className="nodrag note-actions absolute inset-x-0 top-full mt-2 flex items-center gap-1.5 rounded-lg bg-white px-2 py-0.5 text-xs shadow-md">
            {canEdit && !n.body.trim() && <button className="shrink-0" onClick={() => begin(n, "body")}>内容を追加</button>}
            <span className="ml-auto flex min-w-0 items-center gap-1">
              <span aria-hidden className="author-dot" style={{ backgroundColor: proposer.color.dot }} />
              <span className="truncate">{proposer.name}</span>
            </span>
          </div>}
        </>}
      </div> },
    });
  }

  return <section ref={section} data-readonly={!canEdit} className="flex min-w-0 flex-1 flex-col" onKeyDown={e => {
    if ((e.target as Element).closest("input,textarea,select,button") || editing) return;
    if (canEdit && e.key === "Delete") remove();
    if (chosen.length === 1 && ["F2", "Enter"].includes(e.key)) begin(chosen[0], e.key === "F2" ? "title" : "details");
  }}>
    <datalist id={categoryListId}>{categories.filter(c => c !== "未分類").map(c => <option key={c}>{c}</option>)}</datalist>
    <div className="tools">
      {canEdit && <><button className="primary" disabled={!!editing} onClick={() => add()}>＋ アイデア</button>
      <button disabled={!!editing || chosen.length + chosenGroups.length < 2 || levels.size !== 1} onClick={() => group()}>グループ化</button>
      {chosenGroups.length > 0 && <small>{levels.size > 1 ? "同じ階層から選択してください" :
        "選択中のグループ " + chosenGroups.length + "件"}</small>}</>}
      <select disabled={!!editing} value={filter} onChange={e => { setFilter(e.target.value); select([]); setLine(""); }}>
        <option value="">すべての分類</option>
        {categories.map(c => <option key={c}>{c}</option>)}
      </select>
      {canEdit && chosen.length > 0 && !editing && <button onClick={remove}>削除</button>}
      {canEdit && line && !editing && <button onClick={() => {
        commit({ ...board, edges: edges.filter(e => e.source + e.target !== line) });
        setLine("");
      }}>接続解除</button>}
      <button onClick={() => show({ title: "操作説明", message: canEdit ?
        "背景をダブルクリックして追加。タイトルで Enter を押すと内容に移ります。\nカード内の内容欄は Enter で確定、Shift＋Enter で改行。\n右上のボタンで開閉できる詳細パネルでは、内容欄の Enter は改行です。\nどちらも Ctrl / Cmd＋Enter で確定、Esc で取消。未適用の入力がある場合は破棄を確認します。\nカードやグループの見出しはクリックで選択、Shift＋クリックで複数選択できます。同じ階層の要素を選び「グループ化」を押します。\nカードの辺にカーソルを合わせると接続点が表示されます。タッチ操作ではカードをタップして接続点を表示します。そこから別のカードの接続点へドラッグすると、矢印でつながります。逆向きにもつなぐと両端に矢印が付きます。" :
        "背景をドラッグして移動。選択したカードの詳細は右上のボタンで開閉できます。" })}>操作説明</button>
    </div>
    <div className="canvas-layout relative flex min-h-0 flex-1">
      <div ref={pane} className="relative min-w-0 flex-1" onDoubleClick={e => {
        if (canEdit && !editing && (e.target as Element).closest(".react-flow__pane"))
          add("", flow.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}>
        <ReactFlow<CardNode> nodes={cards} nodeTypes={nodeTypes} elevateNodesOnSelect={false}
          onInit={api => { flow.current = api; setReady(true); setZoom(Math.round(api.getZoom() * 100)); }}
          onMove={(_, viewport) => setZoom(Math.round(viewport.zoom * 100))}
          edges={edges.filter(e => shown.some(n => n.id === e.source) && shown.some(n => n.id === e.target))
            .map(e => ({ ...e, id: e.source + e.target, selected: line === e.source + e.target,
              markerStart: e.bidirectional ? arrow : undefined, markerEnd: arrow,
              sourceHandle: e.sourceHandle ?? "right", targetHandle: e.targetHandle ?? "left" }))}
          multiSelectionKeyCode="Shift" selectionKeyCode={null} deleteKeyCode={null} zoomOnDoubleClick={false}
          nodesDraggable={canEdit && !editing} nodesConnectable={canEdit && !editing} elementsSelectable={!editing}
          connectionMode={ConnectionMode.Loose}
          onConnect={({ source, target, sourceHandle, targetHandle }) => {
            if (!canEdit) return;
            const next = connect(edges, {
              source, target,
              sourceHandle: connectionSide.safeParse(sourceHandle).data,
              targetHandle: connectionSide.safeParse(targetHandle).data,
            });
            if (next !== edges) commit({ ...board, edges: next });
          }}
          onEdgeClick={(_, e) => setLine(e.id)}
          onPaneClick={() => discardThen(() => { close(); select([]); setLine(""); })}
          onNodeClick={(event, node) => {
            if (event.shiftKey || frames.has(node.id) || draft?.id === node.id ||
                (event.target as Element).closest("button, input, textarea, .react-flow__handle")) return;
            discardThen(() => {
              close();
              select([node.id]);
            });
          }}
          onNodeContextMenu={(e, node) => {
            e.preventDefault();
            const n = nodes.find(x => x.id === node.id);
            if (!n) return;
            discardThen(() => {
              close();
              select([n.id]);
              setMenu({ node: n, x: e.clientX, y: e.clientY });
            });
          }}
          onNodesChange={changes => {
            const dimensions = changes.getByType("dimensions");
            if (dimensions.length) setSizes(previous => {
              let next: typeof previous | undefined;
              for (const { id, dimensions: size } of dimensions) {
                if (!size) continue;
                const current = (next ?? previous)[id];
                if (current?.width === size.width && current.height === size.height) continue;
                next ??= { ...previous };
                next[id] = size;
              }
              return next ?? previous;
            });
            if (changes.getByType("select").length && !editing) {
              select(changes.applyTo(cards).filter(n => n.selected).map(n => n.id));
              setLine("");
            }
            const moves = changes.getByType("position");
            if (!canEdit || !moves.length || editing) return;
            const next = { ...positions };
            for (const m of moves) if (m.position) next[m.id] = m.position;
            if (moves.some(m => m.dragging)) {
              dragVersions.current ??= new Map(nodes.map(n => [n.id, n.version]));
              return setPositions(next);
            }
            const versions = dragVersions.current;
            dragVersions.current = null;
            setPositions({});
            const moved = moveMembers(board, frames, next);
            if (moved.some((n, i) => n.x !== nodes[i].x || n.y !== nodes[i].y)) {
              commit({ ...board, nodes: moved.map((n, i) => n === nodes[i] ? n :
                { ...n, version: versions?.get(n.id) ?? n.version }) });
            }
          }}>
          <Background gap={20} />
        </ReactFlow>
        <div className="zoom-bar">
          <button aria-label="縮小" onClick={() => flow.current?.zoomOut()}>−</button>
          <button aria-label="等倍に戻す" onClick={() => flow.current?.zoomTo(1)}>{zoom}%</button>
          <button aria-label="拡大" onClick={() => flow.current?.zoomIn()}>＋</button>
          <button onClick={() => flow.current?.fitView({ maxZoom: 1 })}>全体表示</button>
        </div>
        {!shown.length && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 rounded-lg bg-white p-2">
          {filter ? <button onClick={() => setFilter("")}>該当なし · 絞り込みを解除</button> :
            canEdit ? <button onClick={() => add()}>最初のアイデアを追加</button> : "まだアイデアがありません"}
        </div>}
        {canEdit && <div className="quick">
          <input placeholder="アイデアを入力して Enter" disabled={!!editing} value={quick}
            onChange={e => setQuick(e.target.value)} onKeyDown={e => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && quickTitle.success)
                add(quickTitle.data);
            }} />
          <button className="primary" disabled={!!editing || !quickTitle.success}
            onMouseDown={e => e.preventDefault()} onClick={() => add(quick.trim())}>追加</button>
          {quick.trim() && !quickTitle.success && <span className="w-full" role="alert">{quickTitle.error.issues[0].message}</span>}
        </div>}
      </div>
      {menu && <Popup x={menu.x} y={menu.y} close={() => setMenu(undefined)}>
        <button onClick={() => begin(menu.node, "details")}>詳細を開く</button>
        {canEdit && <>
          <button onClick={() => begin(menu.node, "details", true)}>分類</button>
          {menu.node.group && <button onClick={() => assign(menu.node, null)}>グループから離脱</button>}
          {hierarchy.filter(({ group }) => group.id !== menu.node.group).map(({ group, path }) =>
            <button key={group.id} onClick={() => assign(menu.node, group.id)}>「{path}」に追加</button>)}
          <button className="text-red-700" onClick={remove}>削除</button>
        </>}
      </Popup>}
      {detailsOpen && <aside className="details" id="idea-details" onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.target instanceof HTMLInputElement && e.target.name === "title") return handleDirectKey(e);
        if (e.key === "Escape") discardThen(close);
        if (canEdit && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (!e.repeat && (modified || creating)) apply();
        }
      }}>
        <strong>{creating ? "アイデアを追加" : "アイデアの詳細"}</strong>
        {!draft ? <p className="mt-4 text-slate-500">{selected.length > 1 ?
          "詳細を表示するにはアイデアを1件だけ選択してください。" : "アイデアを選択してください。"}</p> : <>
        {isTeam && (() => {
          const proposer = resolveAuthor(authors, draft.authorId, currentUser);
          return <p className="author-badge">
            <span aria-hidden className="author-dot" style={{ backgroundColor: proposer.color.dot }} />
            <span>提案者：{proposer.name}</span>
          </p>;
        })()}
        <label>タイトル<input key={draft.id} name="title" placeholder="タイトルを入力" readOnly={!canEdit} value={draft.title}
          onChange={e => updateDraft({ ...draft, title: e.target.value })} />
          {errors.title && <span role="alert">{errors.title}</span>}
        </label>
        <label>内容<textarea name="body" placeholder="内容を入力（任意）" readOnly={!canEdit} rows={6} value={draft.body}
          onChange={e => updateDraft({ ...draft, body: e.target.value })} />
          {canEdit && <small>Enter で改行、Ctrl / Cmd＋Enter で確定</small>}
          {errors.body && <span role="alert">{errors.body}</span>}
        </label>
        {additionalFields}
        {canEdit && <>
          <button className="primary" disabled={!modified && !creating} onClick={apply}>{creating ? "追加" : "適用"}</button>
          <button disabled={!modified && !creating} onClick={() => discardThen(close)}>キャンセル</button>
          {current && <button onClick={remove}>削除</button>}
        </>}
        </>}
      </aside>}
    </div>
    {!conflictOpen && deleted && draft && <IdeaConflict draft={draft} board={board} canEdit={canResolve ?? canEdit} busy={busy} resolve={keep => {
      if (!keep) return close();
      const group = groups.some(g => g.id === draft.group) ? draft.group : null;
      const restored = { ...draft, group, id: crypto.randomUUID(), version: undefined, authorId: currentUser.id };
      if (!idea.safeParse(restored).success) {
        select([restored.id]);
        edit(restored);
        setMode("title");
      } else if (commit({ ...board, nodes: [...nodes, restored] })) close();
    }} />}
    {dialog}
  </section>;
}
