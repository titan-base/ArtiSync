export const personalSlug = "personal";

export function ideasPath(projectId: string, slug = personalSlug) {
  return "/w/" + encodeURIComponent(slug) + "/p/" + projectId + "/ideas";
}
