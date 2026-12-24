export type Idea = {
  id: string;
  version?: number;
  authorId?: string;
  title: string;
  body: string;
  category: string;
  group: string | null;
  x: number;
  y: number;
};

type Side = "left" | "right" | "top" | "bottom";
type FileInfo = { id: string; name: string; parent: string | null; deleted: boolean };

export type Board = FileInfo & {
  kind: "board";
  nodes: Idea[];
  groups: { version?: number; id: string; name: string; parent?: string | null }[];
  edges: { source: string; target: string; sourceHandle?: Side; targetHandle?: Side; bidirectional?: boolean }[];
};

export type Item = (FileInfo & { kind: "folder" }) | Board;

export type IdeaState = { files: Item[]; revision: number };
export type IdeaScope = { workspaceId: string; projectId: string; userId: string };
export type SaveIdeaInput = { files: Item[]; revision: number; operation: string };
export type SaveIdeaResult =
  | { status: "saved"; files: Item[]; revision: number }
  | { status: "conflict"; files: Item[]; revision: number };

// 既存ノードの提案者IDは変更せず保持し、新規ノードにだけ操作者のIDを設定する。
export function stampAuthors(previousFiles: readonly Item[], nextFiles: readonly Item[], editorUserId: string): Item[] {
  const existingAuthors = new Map<string, string>();
  for (const item of previousFiles) {
    if (item.kind !== "board") continue;
    for (const node of item.nodes) {
      if (node.authorId) existingAuthors.set(`${item.id}:${node.id}`, node.authorId);
    }
  }
  return nextFiles.map((item) => {
    if (item.kind !== "board") return item;
    return {
      ...item,
      nodes: item.nodes.map((node) => ({
        ...node,
        authorId: existingAuthors.get(`${item.id}:${node.id}`) ?? editorUserId,
      })),
    };
  });
}

export interface IdeaRepository {
  find(scope: Pick<IdeaScope, "workspaceId" | "projectId">): Promise<(IdeaState & { operation: string | null }) | undefined>;
  save(
    scope: IdeaScope,
    input: SaveIdeaInput,
    prepare: (current: IdeaState | undefined) => Item[],
  ): Promise<SaveIdeaResult>;
}
