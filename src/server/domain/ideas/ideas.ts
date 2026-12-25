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

export type IdeaScope = { workspaceId: string; projectId: string; userId: string };
