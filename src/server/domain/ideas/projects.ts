export type Idea = {
  id: string;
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
  groups: { id: string; name: string; parent?: string | null }[];
  edges: { source: string; target: string; sourceHandle?: Side; targetHandle?: Side; bidirectional?: boolean }[];
};
export type Item = (FileInfo & { kind: "folder" }) | Board;

export type Project = { id: string; name: string; files: Item[]; revision: number };
export type Save = Pick<Project, "revision" | "files"> & { operation: string };
export interface Projects {
  list(owner: string): Promise<Pick<Project, "id" | "name">[]>;
  create(owner: string, name: string): Promise<string>;
  find(owner: string, id: string): Promise<(Project & { operation: string | null }) | undefined>;
  update(owner: string, id: string, input: Save): Promise<boolean>;
}
