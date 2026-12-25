export function ideasPath(slug: string, projectId: string) {
  return "/w/" + encodeURIComponent(slug) + "/p/" + projectId + "/ideas";
}

export function ideasApiPath(slug: string, projectId: string) {
  return "/api/workspaces/" + encodeURIComponent(slug) + "/projects/" + projectId + "/ideas";
}
