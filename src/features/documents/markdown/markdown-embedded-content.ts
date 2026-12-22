import { markdownLanguage } from "@codemirror/lang-markdown";
import type { DocumentEntry, DocumentListing } from "@/server/domain/documents/documents";
import { markdownFrontMatter, matchWikiDocuments } from "./markdown-extensions";

export type EmbeddedDocument = Pick<DocumentEntry, "id" | "title" | "body">;
export type EmbedCandidate = Pick<DocumentListing, "id" | "title" | "body">;

export { markdownFrontMatter } from "./markdown-extensions";

export function embeddedWikiTarget(title: string, target: string) {
  return target.startsWith("#") ? title + target : target;
}

export function headingLabel(source: string) {
  return source.split("\n", 1)[0].replace(/^#{1,6}[ \t]+|[ \t]+#+$/g, "").trim();
}

function headingSlug(label: string) {
  return label.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").replace(/\s/gu, "-");
}

export function findMarkdownAnchor(body: string, anchor: string) {
  if (!anchor) return;
  const offset = markdownFrontMatter(body)?.[0].length ?? 0;
  const markdown = body.slice(offset);
  const blocks = markdownLanguage.parser.parse(markdown).topNode;
  if (anchor.startsWith("^")) {
    if (!/^\^[\w-]+$/.test(anchor)) return;
    for (let node = blocks.firstChild; node; node = node.nextSibling) {
      if (node.name === "FencedCode" || node.name === "CodeBlock") continue;
      const source = markdown.slice(node.from, node.to);
      const lines = source.split("\n");
      const last = lines.at(-1)?.trimEnd();
      if (last === anchor) {
        if (lines.length > 1) return { from: offset + node.from, to: offset + node.to - (lines.at(-1)?.length ?? 0) };
        const previous = node.prevSibling;
        if (previous) return { from: offset + previous.from, to: offset + previous.to };
      }
      if (last?.endsWith(" " + anchor)) return { from: offset + node.from, to: offset + node.from + source.trimEnd().length - anchor.length, blockId: anchor };
    }
    return;
  }

  const normalizedAnchor = anchor.normalize("NFC");
  const usedSlugs = new Set<string>();
  const suffixes = new Map<string, number>();
  let fallback: typeof blocks.firstChild = null;
  let heading: typeof blocks.firstChild = null;
  for (let node = blocks.firstChild; node; node = node.nextSibling) {
    if (!/^(?:ATX|Setext)Heading[1-6]$/.test(node.name)) continue;
    const label = headingLabel(markdown.slice(node.from, node.to));
    if (label.normalize("NFC") === normalizedAnchor) {
      heading = node;
      break;
    }
    const base = headingSlug(label);
    if (!base) continue;
    let slug = base;
    let suffix = suffixes.get(base) ?? 0;
    while (usedSlugs.has(slug)) slug = base + "-" + ++suffix;
    usedSlugs.add(slug);
    suffixes.set(base, suffix);
    if (slug === normalizedAnchor) fallback = node;
  }

  heading ??= fallback;
  if (!heading) return;
  const level = Number(heading.name.at(-1));
  for (let sibling = heading.nextSibling; sibling; sibling = sibling.nextSibling) {
    const siblingLevel = /^(?:ATX|Setext)Heading([1-6])$/.exec(sibling.name)?.[1];
    if (siblingLevel && Number(siblingLevel) <= level) {
      return { from: offset + heading.from, to: offset + sibling.from };
    }
  }
  return { from: offset + heading.from, to: body.length };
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
