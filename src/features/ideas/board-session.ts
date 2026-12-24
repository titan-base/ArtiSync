import type { Board, Idea, Item } from "@/lib/ideas";
import type { Colors, Directory, EventDiff, FileChange, Participant, Snapshot } from "@/server/domain/ideas/operations";
import { mergeDiff, plan, revisionAction, type Pending } from "./board-changes";

export const ideaAccessChanged = "artisync:ideas:access-changed";
export type Conflict = { boardId: string; draft: Idea; latest?: Idea };
type State = {
  files: Item[]; colors: Colors; participants?: Participant[]; conflict?: Conflict;
  boardRemoved?: string; checking?: boolean;
  offline: boolean; changing: boolean; loading: boolean; denied: boolean; hidden: boolean; status: string;
};
const json = (body: unknown, method = "POST") => ({
  method, signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export class BoardSession {
  private state: State;
  private listeners = new Set<() => void>();
  private buffered = new Map<number, EventDiff>();
  private gapTimer?: ReturnType<typeof setTimeout>;
  private initial?: Snapshot;
  private tab = "";
  private active?: string;
  private source?: EventSource;
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private treeRequest = 0;
  private editing: string | null = null;
  private queue: Pending[] = [];
  private confirmed = new Map<string, Snapshot>();
  private sending = false;
  private running = false;
  private writable = false;

  constructor(private base: string, files: Item[], colors: Colors, initialId?: string) {
    const seed = files.find(f => f.id === initialId && f.kind === "board");
    if (seed?.kind === "board" && "revision" in seed && typeof seed.revision === "number") {
      this.initial = { ...seed, revision: seed.revision, authorColors: colors };
      this.confirmed.set(seed.id, this.initial);
    }
    const loading = !this.initial && seed?.kind === "board" && !seed.nodes.length;
    this.state = { files, colors, changing: false, offline: false, loading, denied: false, hidden: false, status: "保存済み" };
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  snapshot = () => this.state;
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private url(id: string) { return this.base + "/boards/" + id; }
  private close() {
    clearTimeout(this.timer);
    clearTimeout(this.gapTimer);
    this.gapTimer = undefined;
    this.buffered.clear();
    this.source?.close();
    this.source = undefined;
    this.generation++;
  }
  private revoke(status: number) {
    this.close();
    this.writable = false;
    this.queue = [];
    this.set({ denied: true, hidden: status !== 403, participants: [], status: "アクセス権限が変更されました" });
    if (status === 403) window.dispatchEvent(new Event(ideaAccessChanged));
  }
  private fail = () => {
    if (!this.running || this.state.hidden) return;
    this.close();
    this.set({ offline: true, participants: [] });
    this.timer = setTimeout(() => this.load(), 2000);
  };
  private warn = (event: BeforeUnloadEvent) => {
    if (this.queue.length || this.state.changing || this.state.conflict) event.preventDefault();
  };
  start(id: string | undefined, canEdit: boolean) {
    this.tab ||= crypto.randomUUID();
    this.running = true;
    this.writable = canEdit;
    if (!canEdit) this.queue = [];
    if (this.active !== id) this.editing = null;
    this.active = id;
    this.set({ participants: undefined, denied: !canEdit, loading: !!id,
      boardRemoved: id ? undefined : this.state.boardRemoved,
      status: id && this.state.boardRemoved ? "保存済み" : this.state.status });
    window.addEventListener("beforeunload", this.warn);
    window.addEventListener("offline", this.fail);
    window.addEventListener("online", this.retry);
    window.addEventListener("focus", this.refreshTree);
    const interval = setInterval(this.refreshTree, 15000);
    if (id || !this.state.boardRemoved) void this.load(this.initial?.id === id ? this.initial : undefined);
    this.initial = undefined;
    return () => {
      this.running = false;
      this.close();
      window.removeEventListener("beforeunload", this.warn);
      window.removeEventListener("offline", this.fail);
      window.removeEventListener("online", this.retry);
      window.removeEventListener("focus", this.refreshTree);
      clearInterval(interval);
    };
  }
  private retry = () => { if (this.state.offline) void this.load(); };
  // ツリー変更はボードの revision を進めないので、フォーカス復帰時と定期的に別途確認する。
  private refreshTree = () => {
    if (!this.state.offline && !this.state.hidden && !this.state.loading && !this.state.changing)
      void this.readTree();
  };
  private async readTree(missing?: string) {
    const request = ++this.treeRequest;
    const generation = this.generation;
    const current = () => request === this.treeRequest && generation === this.generation;
    try {
      const res = await fetch(this.base + "/tree", { cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (!current()) return;
      if ([401,403,404].includes(res.status)) return this.revoke(res.status);
      if (!res.ok) return this.fail();
      const data: Directory = await res.json();
      if (!current()) return;
      if (missing) data.files = data.files.filter(f => f.id !== missing);
      const ids = new Set(data.files.filter(f => f.kind === "board").map(f => f.id));
      this.queue = this.queue.filter(item => ids.has(item.boardId));
      for (const id of this.confirmed.keys()) if (!ids.has(id)) this.confirmed.delete(id);
      if (this.state.conflict && !ids.has(this.state.conflict.boardId)) this.set({ conflict: undefined, checking: false });
      if (this.active && !ids.has(this.active)) {
        const boardRemoved = this.active;
        this.close();
        this.active = undefined;
        this.editing = null;
        this.set({ boardRemoved, participants: undefined, loading: false, offline: false,
          status: "開いていたボードは削除されました" });
      }
      this.directory(data);
      void this.flush();
    } catch { if (current()) this.fail(); }
  }
  private directory(data: Directory) {
    const previous = new Map(this.state.files.map(f => [f.id, f]));
    const files = data.files.map(f => {
      const old = previous.get(f.id);
      return f.kind === "board" && old?.kind === "board" ? { ...old, name: f.name, parent: f.parent } : f;
    });
    this.set({ files, colors: { ...this.state.colors, ...data.authorColors } });
  }
  private async load(seed?: Snapshot) {
    this.close();
    const generation = this.generation;
    const id = this.active;
    if (!this.running || this.state.changing || this.state.hidden) return;
    try {
      if (this.state.checking && this.state.conflict) {
        await this.checkConflict(this.state.conflict);
        if (generation !== this.generation) return;
      }
      let value: Directory | Snapshot | undefined = seed;
      if (!value) {
        const res = await fetch(id ? this.url(id) : this.base + "/tree", { cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (generation !== this.generation) return;
        if (id && res.status === 404) return this.readTree(id);
        if ([401,403,404].includes(res.status)) return this.revoke(res.status);
        if (!res.ok) return this.fail();
        value = await res.json();
      }
      if (generation !== this.generation) return;
      if (!value) return this.fail();
      if ("files" in value) {
        this.directory(value);
        this.set({ loading: false, offline: false });
        return this.flush();
      }
      if (!id) return;
      const board: Snapshot = value;
      this.confirmed.set(id, board);
      this.render(id);
      const source = new EventSource(this.url(id) + "/stream?since=" + board.revision + "&tab=" + this.tab);
      this.source = source;
      const heartbeat = () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(this.fail, 20000);
      };
      heartbeat();
      source.addEventListener("ping", () => { if (source === this.source) heartbeat(); });
      source.addEventListener("board-deleted", () => {
        if (source !== this.source) return;
        this.close();
        this.set({ loading: true });
        void this.readTree(id);
      });
      source.onerror = () => { if (source === this.source) this.fail(); };
      source.addEventListener("access-revoked", e => {
        if (source === this.source) this.revoke(JSON.parse(e.data).status);
      });
      source.addEventListener("operation", e => {
        if (source !== this.source) return;
        heartbeat();
        this.receive(JSON.parse(e.data));
      });
      source.addEventListener("presence", e => {
        if (source !== this.source) return;
        heartbeat();
        const { members, editable } = JSON.parse(e.data);
        if (editable !== this.writable) return this.revoke(403);
        const first = this.state.loading || this.state.offline;
        this.set({ participants: members, loading: false, offline: false });
        if (first && this.editing) this.presence(this.editing);
        void this.flush();
      });
    } catch { if (generation === this.generation) this.fail(); }
  }
  presence = (node: string | null) => {
    this.editing = node;
    const id = this.active;
    if (!this.writable || !id || !this.source || this.state.offline) return;
    const source = this.source;
    void fetch(this.url(id) + "/presence", json({ tab: this.tab, editingNodeId: node }))
      .then(res => {
        if (source !== this.source) return;
        if (res.status === 404) void this.readTree(id);
        else if ([401,403].includes(res.status)) this.revoke(res.status);
      }).catch(() => { if (source === this.source) this.fail(); });
  };
  private render(id: string) {
    const board = this.confirmed.get(id);
    if (!board) return;
    let display: Board = board;
    const colors = { ...this.state.colors, ...board.authorColors };
    // 欠落版の到着までは確定版を進めず、先着した差分を表示だけに反映する。
    if (id === this.active && this.buffered.size) {
      for (const diff of [...this.buffered.values()].sort((a, b) => a.revision - b.revision)) {
        display = mergeDiff(display, diff);
        Object.assign(colors, diff.authorColors);
      }
    }
    for (const pending of this.queue) display = mergeDiff(display, pending.preview);
    this.set({ files: this.state.files.map(f => f.id === id ? { ...display, parent: f.parent, name: f.name } : f),
      colors });
  }
  private receive(diff: EventDiff) {
    let board = this.confirmed.get(diff.boardId);
    if (!board) return;
    const action = revisionAction(board.id, board.revision, diff);
    if (action === "reload") {
      if (board.id !== this.active) return;
      this.buffered.set(diff.revision, diff);
      this.gapTimer ??= setTimeout(() => {
        this.set({ loading: true });
        void this.load();
      }, 400);
      return;
    }
    if (action === "apply") {
      let current: EventDiff | undefined = diff;
      while (current) {
        board = { ...mergeDiff(board, current), revision: current.revision,
          authorColors: { ...board.authorColors, ...current.authorColors } };
        const operationId = current.operationId;
        this.queue = this.queue.filter(p => p.op.operationId !== operationId);
        if (board.id !== this.active) break;
        this.buffered.delete(board.revision);
        current = this.buffered.get(board.revision + 1);
      }
      this.confirmed.set(board.id, board);
      if (!this.buffered.size) {
        clearTimeout(this.gapTimer);
        this.gapTimer = undefined;
      }
    }
    this.queue = this.queue.filter(p => p.op.operationId !== diff.operationId);
    this.render(board.id);
  }
  private async checkConflict(problem: Conflict) {
    const { boardId, draft } = problem;
    const generation = this.generation;
    const current = () => this.state.conflict === problem && generation === this.generation;
    try {
      const res = await fetch(this.url(boardId), { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!current()) return;
      if (res.status === 404) return this.readTree(boardId);
      if (res.status === 401 || res.status === 403) return this.revoke(res.status);
      if (!res.ok) return this.fail();
      const snapshot: Snapshot = await res.json();
      if (!current()) return;
      const known = this.confirmed.get(boardId);
      const board = known && known.revision > snapshot.revision ? known : snapshot;
      this.confirmed.set(boardId, board);
      if (boardId === this.active) {
        for (const revision of this.buffered.keys()) if (revision <= board.revision) this.buffered.delete(revision);
        const next = this.buffered.get(board.revision + 1);
        if (next) this.receive(next);
        if (!this.buffered.size) {
          clearTimeout(this.gapTimer);
          this.gapTimer = undefined;
        }
      }
      this.render(boardId);
      this.set({ checking: false, conflict: { ...problem, latest: this.confirmed.get(boardId)?.nodes.find(n => n.id === draft.id) } });
    } catch { if (current()) this.fail(); }
  }
  private allowed() {
    return this.running && !this.state.checking && this.writable && !this.state.offline && !this.state.loading && !this.state.denied && !this.state.changing;
  }
  commit = (board: Board, next: Board, ungroup?: string) => {
    if (!this.allowed() || this.active !== board.id || board.id !== next.id) return false;
    const pending = plan(board, next, ungroup);
    if (!pending) return true;
    this.queue.push(pending);
    this.render(board.id);
    void this.flush();
    return true;
  };
  flush = async () => {
    if (!this.allowed() || this.sending || this.state.conflict) return;
    const head = this.queue[0];
    if (!head) return;
    this.sending = true;
    this.set({ status: "保存中" });
    const { boardId, op } = head;
    try {
      const res = await fetch(this.url(boardId) + "/operations", json(op));
      if (!this.writable || !this.running) return;
      if ([401,403].includes(res.status)) return this.revoke(res.status);
      const result = await res.json();
      if (!this.running || !this.writable || !this.confirmed.has(boardId)) return;
      if (res.ok) {
        this.queue = this.queue.filter(p => p !== head);
        this.receive(result);
      } else if (res.status === 404 && result.code !== "node-deleted") return await this.readTree(boardId);
      else if (res.status >= 500) return this.fail();
      else {
        this.queue = this.queue.filter(p => p !== head);
        this.render(boardId);
        if (head.draft && (result.code === "node-deleted" || (result.code === "node-conflict" && result.latest?.id === head.draft.id))) {
          const conflict = { boardId, draft: head.draft, latest: result.latest };
          this.set({ conflict, checking: true });
          return await this.checkConflict(conflict);
        }
        this.set({ status: "操作が競合したため、最新の状態を表示します" });
        if (this.active === boardId) {
          this.set({ loading: true });
          void this.load();
        }
      }
    } catch { if (this.writable && this.queue.includes(head)) this.fail(); }
    finally {
      this.sending = false;
      if (this.queue.length) void this.flush();
      else if (this.state.status === "保存中") this.set({ status: "保存済み" });
    }
  };
  resolve = (keep: boolean) => {
    const problem = this.state.conflict;
    if (!problem) return;
    if (keep) {
      if (!this.allowed()) return;
      const { boardId, draft, latest } = problem;
      const board = this.confirmed.get(boardId);
      if (!board) return;
      const group = board.groups.some(g => g.id === draft.group) ? draft.group : null;
      const node = { ...draft, group, x: latest?.x ?? draft.x, y: latest?.y ?? draft.y,
        id: latest?.id ?? crypto.randomUUID(), version: latest?.version };
      const base = { ...board, nodes: board.nodes.filter(n => n.id !== draft.id).concat(latest ?? []) };
      const pending = plan(base, { ...base, nodes: base.nodes.filter(n => n.id !== draft.id).concat(node) });
      if (pending) this.queue.unshift(pending);
      this.render(boardId);
    }
    this.set({ conflict: undefined, checking: false, status: "保存済み" });
    void this.flush();
  };
  change = async (input: FileChange) => {
    if (!this.allowed()) return false;
    if (input.action === "delete" && this.queue.length) {
      this.set({ status: "保存が完了してから削除してください" });
      return false;
    }
    this.treeRequest++;
    this.set({ changing: true, status: "保存中" });
    try {
      const { kind, id, action, ...fields } = input;
      const path = this.base + "/" + kind + "s" + (action === "create" ? "" : "/" + id);
      const res = await fetch(path, action === "delete" ? { method: "DELETE", signal: AbortSignal.timeout(15000) } :
        json({ id, ...fields }, action === "create" ? "POST" : "PATCH"));
      if (res.status === 404) { await this.readTree(); return false; }
      if ([401,403].includes(res.status)) { this.revoke(res.status); return false; }
      if (!res.ok) { this.set({ status: "変更できませんでした" }); return false; }
      this.directory(await res.json());
      this.set({ boardRemoved: undefined, status: "保存済み" });
      return true;
    } catch { this.fail(); return false; }
    finally {
      this.set({ changing: false });
      if (this.state.loading || this.state.offline) void this.load();
      else void this.flush();
    }
  };
}
