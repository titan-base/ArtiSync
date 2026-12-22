import { parseDocument, stringify } from "yaml";

const appearance = {
  theme: ["default", "base", "dark", "forest", "neutral", "neo", "neo-dark", "redux", "redux-dark", "redux-color", "redux-dark-color"],
  look: ["classic", "handDrawn", "neo"],
  layout: ["dagre", "elk", "swimlane"],
};

function approvedAppearance(value: unknown) {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(appearance).flatMap(([key, allowed]) => {
    const setting = Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
    return typeof setting === "string" && allowed.includes(setting) ? [[key, setting]] : [];
  }));
}

export function prepareMermaidSource(source: string) {
  const normalized = source.trimStart().replace(/\r\n/g, "\n");
  const frontmatter = /^---[ \t]*\n((?:[^\n]*\n)*?)---[ \t]*(?:\n|$)/.exec(normalized);
  const remainder = frontmatter ? normalized.slice(frontmatter[0].length).trimStart() : normalized;
  const directive = /^%%\s*\{\s*init\s*:\s*([\s\S]*?)\}\s*%%/.exec(remainder);
  const diagram = directive ? remainder.slice(directive[0].length).trimStart() : remainder;
  if (/%%\s*\{/.test(diagram)) throw new Error("設定ディレクティブは図の先頭に置いてください。");

  const frontmatterDocument = frontmatter && parseDocument(frontmatter[1]);
  const directiveDocument = directive && parseDocument(directive[1]);
  if (frontmatterDocument?.errors.length || directiveDocument?.errors.length) {
    throw new Error("Mermaid の設定の書き方を確認してください。");
  }
  const front = frontmatterDocument?.toJS({ maxAliasCount: 0 });
  const local = directiveDocument?.toJS({ maxAliasCount: 0 });
  const config = { ...approvedAppearance(local), ...approvedAppearance(front?.config) };
  const title = typeof front?.title === "string" ? front.title : undefined;
  if (!title && !Object.keys(config).length) return diagram;
  return `---\n${stringify({ ...(title ? { title } : {}), config })}---\n${diagram}`;
}
