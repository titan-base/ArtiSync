import { markdownLanguage } from "@codemirror/lang-markdown";
import type { DocumentEntry, DocumentListing } from "@/server/domain/documents/documents";
import { matchWikiDocuments } from "./obsidian-markdown";

export type EmbeddedDocument = Pick<DocumentEntry, "id" | "title" | "body">;
export type EmbedCandidate = Pick<DocumentListing, "id" | "title" | "body">;

export function markdownFrontMatter(body: string) {
  return /^---[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?=\r?\n|$)/.exec(body);
}

export function headingLabel(source: string) {
  return source.split("\n", 1)[0].replace(/^#{1,6}[ \t]+|[ \t]+#+$/g, "").trim();
}

export function findMarkdownAnchor(body: string, anchor: string) {
  const blocks = markdownLanguage.parser.parse(body).topNode;
  if (anchor.startsWith("^")) {
    if (!/^\^[\w-]+$/.test(anchor)) return;
    for (let node = blocks.firstChild; node; node = node.nextSibling) {
      if (node.name === "FencedCode" || node.name === "CodeBlock") continue;
      const source = body.slice(node.from, node.to);
      const lines = source.split("\n");
      const last = lines.at(-1)?.trimEnd();
      if (last === anchor) {
        if (lines.length > 1) return { from: node.from, to: node.to - (lines.at(-1)?.length ?? 0) };
        const previous = node.prevSibling;
        if (previous) return { from: previous.from, to: previous.to };
      }
      if (last?.endsWith(" " + anchor)) return { from: node.from, to: node.from + source.trimEnd().length - anchor.length, blockId: anchor };
    }
    return;
  }

  for (let node = blocks.firstChild; node; node = node.nextSibling) {
    const level = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name)?.[1];
    if (!level || headingLabel(body.slice(node.from, node.to)) !== anchor) continue;
    let end = body.length;
    for (let sibling = node.nextSibling; sibling; sibling = sibling.nextSibling) {
      const siblingLevel = /^(?:ATX|Setext)Heading([1-6])$/.exec(sibling.name)?.[1];
      if (siblingLevel && Number(siblingLevel) <= Number(level)) {
        end = sibling.from;
        break;
      }
    }
    return { from: node.from, to: end };
  }
}

export function resolveEmbed(target: string, current: EmbeddedDocument, documents: readonly EmbedCandidate[]) {
  const [path, ...parts] = target.split("#");
  const anchor = parts.join("#").trim();
  const matches = path.trim() ? matchWikiDocuments(documents, path) : [current];
  if (matches.length !== 1) return;
  const match = matches[0].id === current.id ? current : matches[0];
  if (match.body === undefined) return;
  if (!anchor) return match.id === current.id ? undefined : { title: match.title, body: match.body };
  const range = findMarkdownAnchor(match.body, anchor);
  if (!range) return;
  return { title: match.title, body: match.body.slice(range.from, range.to).trimEnd() };
}
