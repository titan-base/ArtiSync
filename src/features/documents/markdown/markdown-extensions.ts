import type { Text } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";

type MarkdownExtension = NonNullable<NonNullable<Parameters<typeof markdown>[0]>["extensions"]>;

const inlineSyntax = [
  { name: "MarkdownHighlight", delimiter: "==", marker: "=" },
  { name: "MarkdownComment", delimiter: "%%", marker: "%" },
  { name: "WikiLink", delimiter: "]]", marker: "[[" },
  { name: "WikiEmbed", delimiter: "]]", marker: "![[" },
] as const;

export const markdownExtensions: MarkdownExtension = {
  defineNodes: [...inlineSyntax.map(({ name }) => name), "ExtensionMark", "InlineMath"],
  parseBlock: [{
    name: "ExtendedTask",
    after: "TaskList",
    leaf(context, leaf) {
      const marker = /^\[[^\]\r\n]\](?=[ \t]|$)/u.exec(leaf.content)?.[0];
      if (!marker || context.parentType().name !== "ListItem") return null;
      return {
        nextLine: () => false,
        finish(parser, block) {
          parser.addLeafElement(block, parser.elt("Task", block.start, block.start + block.content.length, [
            parser.elt("TaskMarker", block.start, block.start + marker.length),
            ...parser.parser.parseInline(block.content.slice(marker.length), block.start + marker.length),
          ]));
          return true;
        },
      };
    },
  }],
  parseInline: [{
    name: "MarkdownInlineMath",
    before: "Emphasis",
    parse(context, next, pos) {
      if (next !== 36 || context.char(pos - 1) === 36 || context.char(pos + 1) === 36) return -1;
      const match = /^\$(?!\s)((?:\\.|[^\\$\n])+?)\$(?![$\d])/.exec(context.slice(pos, context.end));
      if (!match || /\s$/.test(match[1])) return -1;
      return context.addElement(context.elt("InlineMath", pos, pos + match[0].length));
    },
  }, {
    name: "MarkdownInlineExtension",
    before: "Link",
    parse(context, next, pos) {
      if (next !== 61 && next !== 37 && next !== 91 && next !== 33) return -1;
      const opening = inlineSyntax.find(({ marker, delimiter }) => {
        const prefix = marker.length === 1 ? delimiter : marker;
        return context.slice(pos, pos + prefix.length) === prefix;
      });
      if (!opening) return -1;
      const size = opening.marker.length === 1 ? opening.delimiter.length : opening.marker.length;
      const remainder = context.slice(pos + size, context.end);
      const close = remainder.indexOf(opening.delimiter);
      if (close <= 0 || remainder.slice(0, close).includes("\n")) return -1;
      const end = pos + size + close + opening.delimiter.length;
      const alias = opening.name === "WikiLink" || opening.name === "WikiEmbed"
        ? remainder.slice(0, close).indexOf("|") : -1;
      const visibleFrom = alias >= 0 ? pos + size + alias + 1 : pos + size;
      const marks = [
        context.elt("ExtensionMark", pos, visibleFrom),
        context.elt("ExtensionMark", end - opening.delimiter.length, end),
      ];
      return context.addElement(context.elt(opening.name, pos, end, opening.name === "MarkdownComment" ? [] : marks));
    },
  }],
};

const readingParser = markdown({ base: markdownLanguage, extensions: markdownExtensions, completeHTMLTags: false }).language.parser;

export function splitWikiLabel(source: string) {
  const [target, ...alias] = source.split(/\\?\|/);
  return { target: target.trim(), alias: alias.join("|").trim() };
}

export const previewWikiEmbedPrefix = "artisync-embed:";

export function withPreviewWikiLinks(body: string, includeEmbeds = false) {
  const parts: string[] = [];
  let previous = 0;
  readingParser.parse(body).iterate({
    enter({ name, from, to, node }) {
      const embed = includeEmbeds && name === "WikiEmbed";
      if (name !== "WikiLink" && !embed) return;
      if (embed) {
        if (node.parent?.name !== "Paragraph" || node.parent.parent?.name !== "Document") return;
        const lineStart = body.lastIndexOf("\n", from - 1) + 1;
        const lineEnd = body.indexOf("\n", to);
        if (body.slice(lineStart, lineEnd === -1 ? body.length : lineEnd).trim() !== body.slice(from, to)) return;
      }
      const { target, alias } = splitWikiLabel(body.slice(from + (embed ? 3 : 2), to - 2));
      if (!target) return;
      const label = (alias || target).replace(/[\\[\]|*_`~$<]/g, "\\$&");
      const encodedTarget = encodeURIComponent(target.trim()).replace(/\(/g, "%28").replace(/\)/g, "%29");
      const link = `[${label}](${embed ? previewWikiEmbedPrefix : "artisync-wiki:"}${encodedTarget})`;
      parts.push(body.slice(previous, from), embed ? `\n\n${link}\n\n` : link);
      previous = to;
      return false;
    },
  });
  return parts.join("") + body.slice(previous);
}

function wikiTitle(title: string) {
  return title.trim().normalize().toLowerCase();
}

export function normalizeWikiTitle(title: string) {
  return wikiTitle(title).replace(/\.md$/, "");
}

export function matchWikiDocuments<T extends { title: string }>(entries: readonly T[], target: string): T[] {
  const title = wikiTitle(target);
  const exact = entries.filter((entry) => wikiTitle(entry.title) === title);
  if (exact.length) return exact;
  const fallback = normalizeWikiTitle(title);
  return entries.filter((entry) => normalizeWikiTitle(entry.title) === fallback);
}

export function markdownLinkToWikiTarget(href: string) {
  if (!href.startsWith("#") && (/^(?:[a-z][\w+.-]*:|\/)/i.test(href) || !/\.md(?:#|$)/i.test(href))) return;
  try {
    const [path, ...fragment] = href.split("#");
    const title = decodeURIComponent(path).split("/").at(-1) ?? "";
    return [title, ...fragment.map(decodeURIComponent)].join("#") || undefined;
  } catch {
    return;
  }
}

export function markdownFrontMatter(body: string) {
  return /^---[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?=\r?\n|$)/.exec(body);
}

export function markdownLinkUrl(source: string) {
  return source.replace(/^<([^<>]*)>$/, "$1");
}

type ReadingTree = ReturnType<typeof readingParser.parse>;
type ReadingNode = ReadingTree["topNode"];

export function normalizeLinkLabel(label: string) {
  return label.trim().replace(/\s+/gu, " ").toLowerCase();
}

export function markdownReferences(body: string, tree: ReadingTree, from = 0) {
  const references = new Map<string, string>();
  tree.iterate({ from, enter({ name, node }) {
    if (name !== "LinkReference") return;
    const label = node.getChild("LinkLabel");
    const url = node.getChild("URL");
    if (label && url) {
      const key = normalizeLinkLabel(body.slice(label.from + 1, label.to - 1));
      if (!references.has(key)) references.set(key, body.slice(url.from, url.to));
    }
    return false;
  } });

  return references;
}

type DocumentReferences = { references: ReadonlyMap<string, string>; key: string; parsedTo: number };
const referenceCache = new WeakMap<Text, DocumentReferences>();

export function resolveDocumentReferences(doc: Text, tree: ReadingTree, frontMatterEnd: number) {
  const cached = referenceCache.get(doc);
  if (cached && cached.parsedTo >= tree.length) return cached;

  const body = doc.toString();
  // CodeMirror may stop parsing far before the last definition.
  const parseAll = tree.length < doc.length &&
    /^[ \t]{0,3}\[[^\n\]]+\]:/m.test(body.slice(Math.max(frontMatterEnd, tree.length - 1)));
  const source = parseAll ? body.slice(frontMatterEnd) : body;
  const references = parseAll
    ? markdownReferences(source, readingParser.parse(source), 0)
    : markdownReferences(body, tree, frontMatterEnd);
  const result = { references, key: JSON.stringify([...references]), parsedTo: parseAll ? doc.length : tree.length };
  referenceCache.set(doc, result);
  return result;
}

export function markdownLinkResolver(body: string, tree: ReadingTree, references: ReadonlyMap<string, string> = markdownReferences(body, tree)) {
  return (node: ReadingNode) => {
    const url = node.getChild("URL");
    if (url) return markdownLinkUrl(body.slice(url.from, url.to));
    if (node.name !== "Link" || body[node.to - 1] !== "]") return;
    const label = node.getChild("LinkLabel");
    const text = label && label.to - label.from > 2
      ? body.slice(label.from + 1, label.to - 1)
      : body.slice(node.from + 1, (label?.from ?? node.to) - 1);
    const destination = references.get(normalizeLinkLabel(text));
    if (destination) return markdownLinkUrl(destination);
  };
}

export function wikiLinkTargets(source: string) {
  const body = source.slice(markdownFrontMatter(source)?.[0].length ?? 0);
  const targets = new Set<string>();
  const tree = readingParser.parse(body);
  const resolveLink = markdownLinkResolver(body, tree);
  tree.iterate({
    enter({ name, from, to, node }) {
      if (name === "Link") {
        const url = resolveLink(node);
        const target = url && markdownLinkToWikiTarget(url);
        const title = target && wikiTitle(target.split("#", 1)[0]);
        if (title) targets.add(title);
        return;
      }
      if (name !== "WikiLink" && name !== "WikiEmbed") return;
      const { target: path } = splitWikiLabel(body.slice(from + (name === "WikiEmbed" ? 3 : 2), to - 2));
      const [target] = path.split("#", 1);
      const title = wikiTitle(target);
      if (title) targets.add(title);
      return false;
    },
  });
  return targets;
}

export function wikiEmbedTitles(source: string) {
  const body = source.slice(markdownFrontMatter(source)?.[0].length ?? 0);
  const titles = new Set<string>();
  readingParser.parse(body).iterate({
    enter({ name, from, to }) {
      if (name !== "WikiEmbed") return;
      const { target } = splitWikiLabel(body.slice(from + 3, to - 2));
      const title = wikiTitle(target.split("#", 1)[0]);
      if (title) titles.add(title);
      return false;
    },
  });
  return titles;
}

export function documentOutgoingLinks(source: string) {
  const body = source.slice(markdownFrontMatter(source)?.[0].length ?? 0);
  const wiki = new Map<string, string>();
  const external = new Set<string>();
  const tree = readingParser.parse(body);
  const resolveLink = markdownLinkResolver(body, tree);
  tree.iterate({
    enter({ name, from, to, node }) {
      if (name === "WikiLink" || name === "WikiEmbed") {
        const { target, alias } = splitWikiLabel(body.slice(from + (name === "WikiLink" ? 2 : 3), to - 2));
        if (target && !wiki.has(target)) wiki.set(target, alias || target);
        return false;
      }
      if (name === "Link" || name === "Autolink") {
        const value = resolveLink(node);
        if (!value) return;
        if (/^https?:\/\//i.test(value)) {
          external.add(value);
        } else {
          const target = markdownLinkToWikiTarget(value);
          if (target && !wiki.has(target)) wiki.set(target, target);
        }
      }
    },
  });
  return { wiki, external };
}

type MentionRange = [number, number];

function rangeLookup(ranges: MentionRange[]) {
  const merged: MentionRange[] = [];
  for (const [from, to] of ranges.sort(([a], [b]) => a - b)) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return (from: number, to: number) => {
    let low = 0, high = merged.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (merged[middle][1] <= from) low = middle + 1;
      else high = middle;
    }
    return low < merged.length && merged[low][0] < to;
  };
}

export function unlinkedMentionFinder(body: string) {
  const start = markdownFrontMatter(body)?.[0].length ?? 0;
  const excluded: MentionRange[] = [];
  const protectedClosers: MentionRange[] = [];
  const source = body.slice(start);

  function collectUrls(text: string, offset: number) {
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'\x60[\]]+/gi)) {
      let depth = 0;
      let length = 0;
      for (const char of match[0]) {
        if (char === "(") depth++;
        if (char === ")" && --depth < 0) break;
        length += char.length;
      }
      const from = offset + match.index;
      excluded.push([from, from + match[0].slice(0, length).replace(/[.,;:!?]+$/, "").length]);
    }
  }

  function collectExcluded(text: string, baseOffset: number, inlineOnly: boolean) {
    // Keep highlighted text in a paragraph even when it starts with indentation.
    const prefix = inlineOnly ? "x " : "";
    let cursor = 0;
    readingParser.parse(prefix + text).iterate({ enter(node) {
      const { name } = node;
      const from = node.from - prefix.length;
      const to = node.to - prefix.length;
      if (name === "MarkdownHighlight") {
        collectUrls(text.slice(cursor, from), baseOffset + cursor);
        collectExcluded(text.slice(from + 2, to - 2), baseOffset + from + 2, true);
        cursor = to;
        return false;
      }
      const protectedCloser = ["FencedCode", "InlineCode", "MarkdownComment"].includes(name);
      const otherUrl = name === "URL" && !/^https?:\/\//i.test(text.slice(from, to));
      if (protectedCloser || otherUrl || ["CodeBlock", "WikiLink", "WikiEmbed", "Link", "LinkReference", "Image", "Autolink", "InlineMath"].includes(name)) {
        const range: MentionRange = [baseOffset + from, baseOffset + to];
        excluded.push(range);
        if (protectedCloser) protectedClosers.push(range);
        return false;
      }
    } });
    collectUrls(text.slice(cursor), baseOffset + cursor);
  }
  collectExcluded(source, start, false);

  function escaped(from: number) {
    let index = from;
    while (body[index - 1] === "\\") index--;
    return (from - index) % 2 !== 0;
  }

  const skipOpen = rangeLookup(excluded);
  const skipClose = rangeLookup(protectedClosers);
  let openFrom: number | undefined;
  let lineEnd = Infinity;
  for (const match of source.matchAll(/\$\$/g)) {
    const from = start + match.index;
    if (from > lineEnd) openFrom = undefined;
    if (escaped(from)) continue;
    if (openFrom !== undefined) {
      if (skipClose(from, from + 2)) continue;
      excluded.push([openFrom, from + 2]);
      openFrom = undefined;
    } else if (!skipOpen(from, from + 2)) {
      const prefix = body.slice(body.lastIndexOf("\n", from - 1) + 1, from);
      const end = body.indexOf("\n", from);
      lineEnd = /^(?:[ \t]*>[ \t]?)*[ \t]{0,3}$/.test(prefix) || end < 0 ? Infinity : end;
      openFrom = from;
    }
  }
  const overlaps = rangeLookup(excluded);
  return (title: string) => {
    if (!title || /[\[\]|#\n]/.test(title)) return;
    const boundary = /^[A-Za-z0-9_-]+$/.test(title);
    for (let from = body.indexOf(title, start); from >= 0; from = body.indexOf(title, from + 1)) {
      const to = from + title.length;
      if (overlaps(from, to) || escaped(from)) continue;
      if (boundary && /[A-Za-z0-9_-]/.test(body[to] ?? "")) continue;
      if (boundary && /[A-Za-z0-9_-]/.test(body[from - 1] ?? "")) {
        // An escaped occurrence can overlap the start of a literal mention.
        const previous = body.lastIndexOf(title, from - 1);
        if (previous < 0 || previous + title.length <= from || !escaped(previous)) continue;
      }
      return { from, to };
    }
  };
}

export function withoutMarkdownComments(body: string) {
  let result = "";
  let previous = 0;
  readingParser.parse(body).iterate({
    enter({ name, from, to }) {
      if (name !== "MarkdownComment") return;
      result += body.slice(previous, from);
      previous = to;
      return false;
    },
  });
  return result + body.slice(previous);
}
