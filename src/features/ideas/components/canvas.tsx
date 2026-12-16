import { useRef, useState } from "react";
import { ReactFlow, Background, Handle, Position, ConnectionMode,
  type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Popup, useDialog } from "./dialog";
import { width, cardHeight, nextPosition } from "../placement";
import { connectionSide, idea, type Idea, type Board } from "@/lib/ideas";

type Props = { board: Board; author: string; canEdit?: boolean; change: (b: Board, debounce?: boolean) => boolean; setDirty: (v: boolean) => void };
type Point = { x: number; y: number };
type Mode = "title" | "body" | "details";
type CardNode = Node<{ content: React.ReactNode }, "card">;

function Card({ data }: NodeProps<CardNode>) {
  return data.content;
}
const nodeTypes = { card: Card };

export function Canvas({ board, author, change, setDirty, canEdit = true }: Props) {
  const pane = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<CardNode> | null>(null);
  const [selected, select] = useState<string[]>([]);
  const [line, setLine] = useState("");
  const [positions, setPositions] = useState<Record<string, Point>>({});
  const [filter, setFilter] = useState("");
  const [quick, setQuick] = useState("");
  const [draft, edit] = useState<Idea>();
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
  const categories = Array.from(new Set(nodes.map(n => n.category || "未分類")));
  const chosen = nodes.filter(n => selected.includes(n.id));
  const current = nodes.find(n => n.id === draft?.id);

  function hasChanges(value: Idea, link: string) {
    return !current || !!link || value.title !== current.title || value.body !== current.body ||
      value.category !== current.category || value.group !== current.group;
  }
  const modified = !!draft && hasChanges(draft, target);
  const quickTitle = idea.shape.title.safeParse(quick);
  function commit(next: Board, debounce = false) {
    if (!canEdit) return false;
    const used = new Set(next.nodes.map(n => n.group));
    return change({ ...next, groups: next.groups.filter(g => used.has(g.id)) }, debounce);
  }

  function close() {
    edit(undefined);
    setDirty(false);
    setTarget("");
    setErrors({});
  }

  function discardThen(action: () => void) {
    if (!modified) return action();
    show({ title: "未適用の入力を破棄しますか？", danger: true, action: "破棄する", submit: action });
  }

  function updateDraft(next: Idea, nextTarget = target) {
    if (!canEdit) return;
    edit(next);
    setTarget(nextTarget);
    setDirty(hasChanges(next, nextTarget));
    setErrors({});
  }

  function begin(n: Idea, kind: Mode, category = false) {
    if (!canEdit && kind !== "details") return;
    discardThen(() => {
      close();
      select([n.id]);
      setMode(kind);
      setFocusCategory(category);
      edit(n);
      setDirty(!nodes.some(x => x.id === n.id));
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
    const n = { ...pos, id: crypto.randomUUID(), title, body: "", category: "", group: null };
    setFilter("");
    if (!title) return begin(n, "title");
    if (commit({ ...board, nodes: [...nodes, n] })) setQuick("");
  }

  function apply() {
    const parsed = idea.safeParse(draft);
    if (!parsed.success) {
      const messages: Record<string, string> = {};
      for (const issue of parsed.error.issues) messages[String(issue.path[0])] ??= issue.message;
      setErrors(messages);
      section.current?.querySelector<HTMLElement>('[name="' + Object.keys(messages)[0] + '"]')?.focus();
      return;
    }
    const n = parsed.data;
    const next = current ? nodes.map(x => x.id === n.id ? n : x) : [...nodes, n];
    if (!modified || commit({ ...board, nodes: next, edges: target ? [...edges, { source: n.id, target }] : edges })) close();
  }

  function linked(source: string, target: string) {
    return source === target || edges.some(e => (e.source === source && e.target === target) ||
      (e.source === target && e.target === source));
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
        const id = crypto.randomUUID();
        if (commit({ ...board, groups: [...groups, { id, name }],
          nodes: nodes.map(n => selected.includes(n.id) ? { ...n, group: id } : n) })) select([]);
      } });
  }

  function assign(node: Idea, group: string | null) {
    commit({ ...board, nodes: nodes.map(n => n.id === node.id ? { ...n, group } : n) });
  }

  const shown = nodes.filter(n => !filter || (n.category || "未分類") === filter);
  if (draft && !current) shown.push(draft);
  const displayHeight = (n: Idea) =>
    sizes[n.id]?.height ?? cardHeight(n);
  const cards: CardNode[] = [];
  for (const g of groups) {
    const members = shown.filter(n => n.group === g.id);
    if (!members.length) continue;
    const xs = members.map(n => n.x), ys = members.map(n => n.y);
    const x = Math.min(...xs) - 18, y = Math.min(...ys) - 44;
    cards.push({
      id: g.id, type: "card", position: positions[g.id] ?? { x, y },
      selectable: false, draggable: canEdit && !filter && !draft, dragHandle: ".heading",
      width: Math.max(...xs) + width + 18 - x,
      height: Math.max(...members.map(n => n.y + displayHeight(n))) + 18 - y,
      zIndex: -1, className: "frame",
      data: { content: <div className="heading">
        {g.name}
        {canEdit && <>
          <button className="nodrag" disabled={!!draft} onClick={() => group(g)}>改名</button>
          <button className="nodrag" disabled={!!draft} onClick={() => commit({ ...board,
            nodes: nodes.map(n => n.group === g.id ? { ...n, group: null } : n) })}>解除</button>
        </>}
      </div> },
    });
  }

  for (const n of shown) {
    const active = selected.includes(n.id);
    const inline = draft?.id === n.id && mode !== "details";
    const frame = cards.find(c => c.id === n.group);
    const members = frame && positions[frame.id] ? nodes.filter(x => x.group === frame.id) : [];
    const position = members.length && frame ? {
      x: n.x + frame.position.x - Math.min(...members.map(x => x.x)) + 18,
      y: n.y + frame.position.y - Math.min(...members.map(x => x.y)) + 44,
    } : positions[n.id] ?? { x: n.x, y: n.y };
    cards.push({
      id: n.id, type: "card", width, measured: sizes[n.id], position, selected: active,
      className: "note", ariaLabel: n.title + " 提案者 " + author,
      data: { content: <div title={author} className="note-content">
        {[Position.Left, Position.Right, Position.Top, Position.Bottom].map(side =>
          <Handle key={side} type="source" position={side} id={side} />)}
        {inline ? <div className="nodrag nowheel" onKeyDown={e => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") close();
          if (e.key === "Enter" && (mode === "title" || e.ctrlKey)) apply();
        }}>
          {mode === "title" ? <input name="title" autoFocus placeholder="タイトル" value={draft.title}
            onChange={e => updateDraft({ ...draft, title: e.target.value })} /> :
            <textarea name="body" autoFocus rows={2} value={draft.body} onChange={e => updateDraft({ ...draft, body: e.target.value })} />}
          {errors[mode] && <p role="alert">{errors[mode]}</p>}
          {canEdit && <button onClick={apply}>適用</button>}<button onClick={close}>取消</button>
        </div> : <>
          <strong className="block break-all text-sm leading-5" onDoubleClick={() => begin(n, "title")}>{n.title}</strong>
          {n.body.trim() && <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-all text-xs" onDoubleClick={() => begin(n, "body")}>{n.body}</p>}
          {n.category && n.category !== "未分類" && <div className="category-pill">{n.category}</div>}
          {active && <div className="nodrag note-actions absolute inset-x-0 top-full mt-2 flex items-center rounded-lg bg-white px-1 text-xs shadow-md">
            {canEdit && !n.body.trim() && <button className="shrink-0" onClick={() => begin(n, "body")}>内容を追加</button>}
            <span className="ml-auto truncate">{author}</span>
            <button title="詳細を開く" onClick={() => begin(n, "details")}>…</button>
          </div>}
        </>}
      </div> },
    });
  }

  return <section ref={section} data-readonly={!canEdit} className="flex min-w-0 flex-1 flex-col" onKeyDown={e => {
    if ((e.target as Element).closest("input,textarea,select,button") || draft) return;
    if (canEdit && e.key === "Delete") remove();
    if (chosen.length === 1 && ["F2", "Enter"].includes(e.key)) begin(chosen[0], e.key === "F2" ? "title" : "details");
  }}>
    <div className="tools">
      {canEdit && <><button className="primary" disabled={!!draft} onClick={() => add()}>＋ アイデア</button>
      <button disabled={!!draft || chosen.length < 2 || chosen.some(n => n.group)} onClick={() => group()}>グループ化</button></>}
      <select disabled={!!draft} value={filter} onChange={e => { setFilter(e.target.value); select([]); setLine(""); }}>
        <option value="">すべての分類</option>
        {categories.map(c => <option key={c}>{c}</option>)}
      </select>
      {canEdit && chosen.length > 0 && !draft && <button onClick={remove}>削除</button>}
      {canEdit && line && !draft && <button onClick={() => {
        commit({ ...board, edges: edges.filter(e => e.source + e.target !== line) });
        setLine("");
      }}>接続解除</button>}
      <button onClick={() => show({ title: "操作説明", message: canEdit ?
        "背景をダブルクリックして追加。タイトルや内容をダブルクリックして編集します。\nShift＋クリックで複数選択。上下左右の点から別のカードの点へドラッグして接続します。\n内容は Ctrl＋Enter で確定、Esc で取り消します。" :
        "背景をドラッグして移動。カードを右クリックして詳細を開けます。" })}>操作説明</button>
    </div>
    <div className="relative flex min-h-0 flex-1">
      <div ref={pane} className="relative min-w-0 flex-1" onDoubleClick={e => {
        if (canEdit && !draft && (e.target as Element).closest(".react-flow__pane"))
          add("", flow.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}>
        <ReactFlow<CardNode> nodes={cards} nodeTypes={nodeTypes}
          onInit={api => { flow.current = api; setZoom(Math.round(api.getZoom() * 100)); }}
          onMove={(_, viewport) => setZoom(Math.round(viewport.zoom * 100))} fitView={!!nodes.length} fitViewOptions={{ maxZoom: 1 }}
          edges={edges.filter(e => shown.some(n => n.id === e.source) && shown.some(n => n.id === e.target))
            .map(e => ({ ...e, id: e.source + e.target, selected: line === e.source + e.target,
              sourceHandle: e.sourceHandle ?? "right", targetHandle: e.targetHandle ?? "left" }))}
          multiSelectionKeyCode="Shift" selectionKeyCode={null} deleteKeyCode={null} zoomOnDoubleClick={false}
          nodesDraggable={canEdit && !draft} nodesConnectable={canEdit && !draft} elementsSelectable={!draft}
          connectionMode={ConnectionMode.Loose}
          onConnect={({ source, target, sourceHandle, targetHandle }) => {
            if (!canEdit || linked(source, target)) return;
            commit({ ...board, edges: [...edges, {
              source, target,
              sourceHandle: connectionSide.parse(sourceHandle),
              targetHandle: connectionSide.parse(targetHandle),
            }] });
          }}
          onEdgeClick={(_, e) => setLine(e.id)}
          onPaneClick={() => discardThen(() => { close(); select([]); setLine(""); })}
          onNodeClick={(_, node) => {
            if (!draft || node.id === draft.id) return;
            discardThen(() => { close(); select([node.id]); });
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
            if (changes.getByType("select").length && !draft) {
              select(changes.applyTo(cards).filter(n => n.selected).map(n => n.id));
              setLine("");
            }
            const moves = changes.getByType("position");
            if (!canEdit || !moves.length || draft) return;
            const next = { ...positions };
            for (const m of moves) if (m.position) next[m.id] = m.position;
            if (moves.some(m => m.dragging)) return setPositions(next);
            setPositions({});
            const moved = nodes.map(n => {
              if (n.group && next[n.group] && !filter) {
                const members = nodes.filter(x => x.group === n.group);
                return { ...n, x: n.x + next[n.group].x - Math.min(...members.map(x => x.x)) + 18,
                  y: n.y + next[n.group].y - Math.min(...members.map(x => x.y)) + 44 };
              }
              return next[n.id] ? { ...n, ...next[n.id] } : n;
            });
            if (moved.some((n, i) => n.x !== nodes[i].x || n.y !== nodes[i].y)) {
              commit({ ...board, nodes: moved }, !Object.keys(positions).length);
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
          <input placeholder="アイデアを入力して Enter" disabled={!!draft} value={quick}
            onChange={e => setQuick(e.target.value)} onKeyDown={e => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && quickTitle.success)
                add(quickTitle.data);
            }} />
          <button className="primary" disabled={!!draft || !quickTitle.success}
            onMouseDown={e => e.preventDefault()} onClick={() => add(quick.trim())}>追加</button>
          {quick.trim() && !quickTitle.success && <span className="w-full" role="alert">{quickTitle.error.issues[0].message}</span>}
        </div>}
      </div>
      {menu && <Popup x={menu.x} y={menu.y} close={() => setMenu(undefined)}>
        <button onClick={() => begin(menu.node, "details")}>詳細を開く</button>
        {canEdit && <>
          <button onClick={() => begin(menu.node, "details", true)}>分類</button>
          {menu.node.group && <button onClick={() => assign(menu.node, null)}>グループから離脱</button>}
          {groups.filter(g => g.id !== menu.node.group).map(g =>
            <button key={g.id} onClick={() => assign(menu.node, g.id)}>「{g.name}」に追加</button>)}
          <button className="text-red-700" onClick={remove}>削除</button>
        </>}
      </Popup>}
      {draft && mode === "details" && <aside className="details">
        <div className="flex items-center justify-between">
          <strong>アイデアの詳細</strong>
          <button aria-label="詳細を閉じる" onClick={() => discardThen(close)}>×</button>
        </div>
        <label>タイトル<input name="title" readOnly={!canEdit} value={draft.title}
          onChange={e => updateDraft({ ...draft, title: e.target.value })} />
          {errors.title && <span role="alert">{errors.title}</span>}
        </label>
        <label>内容<textarea name="body" readOnly={!canEdit} rows={6} value={draft.body}
          onChange={e => updateDraft({ ...draft, body: e.target.value })} />
          {errors.body && <span role="alert">{errors.body}</span>}
        </label>
        <label>分類<input name="category" autoFocus={focusCategory} readOnly={!canEdit} list="categories"
          placeholder="未分類" value={draft.category} onChange={e => updateDraft({ ...draft, category: e.target.value })} />
          {errors.category && <span role="alert">{errors.category}</span>}
        </label>
        <datalist id="categories">{categories.filter(c => c !== "未分類").map(c => <option key={c}>{c}</option>)}</datalist>
        <label>グループ<select disabled={!canEdit} value={draft.group ?? ""}
          onChange={e => updateDraft({ ...draft, group: e.target.value || null })}>
          <option value="">なし</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select></label>
        {canEdit && <>
          <label>接続先を選択<select value={target} onChange={e => updateDraft(draft, e.target.value)}>
            <option value="">追加しない</option>{nodes.filter(n => !linked(draft.id, n.id)).map(n =>
              <option key={n.id} value={n.id}>{n.title}</option>)}
          </select></label>
          <button className="primary" onClick={apply}>適用</button>
          <button onClick={close}>キャンセル</button>
          <button onClick={remove}>削除</button>
        </>}
      </aside>}
    </div>
    {dialog}
  </section>;
}
