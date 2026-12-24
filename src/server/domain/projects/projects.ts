export type Project = { id: string; name: string; position: number };

export interface ProjectRepository {
  list(workspaceId: string): Promise<Project[]>;
  find(workspaceId: string, id: string): Promise<Project | undefined>;
  create(workspaceId: string, name: string): Promise<Project>;
  rename(workspaceId: string, id: string, name: string): Promise<Project | undefined>;
  remove(workspaceId: string, id: string): Promise<boolean>;
}
