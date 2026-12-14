import { markdownLanguage } from "@codemirror/lang-markdown";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { markdownFrontMatter } from "./markdown-embedded-content";
import { withoutMarkdownComments } from "./markdown-extensions";

export function documentMetadata(body: string) {
  const frontMatter = markdownFrontMatter(body);
  const properties = new Map<string, string>();
  const tags = new Set<string>();
  const addTag = (tag: string) => {
    const clean = tag.replace(/^#/, "").trim();
    if (clean && !/^\d+$/.test(clean)) tags.add(clean.toLowerCase());
  };
  if (frontMatter) {
    const yaml = parseDocument(frontMatter[1]);
    if (!yaml.errors.length && isMap(yaml.contents)) {
      for (const { key, value } of yaml.contents.items) {
        if (!isScalar(key) || typeof key.value !== "string") continue;
        properties.set(key.value, isSeq(value) ? "リスト" : isScalar(value) && typeof value.value === "boolean" ? "チェックボックス"
          : isScalar(value) && typeof value.value === "number" ? "数値" : isScalar(value) ? "テキスト" : "その他");
        if (key.value !== "tags") continue;
        const items = isSeq(value) ? value.items : [value];
        for (const item of items) {
          if (isScalar(item) && typeof item.value === "string") item.value.split(/\s*,\s*/).forEach(addTag);
        }
      }
    }
  }
  const source = withoutMarkdownComments(frontMatter ? body.slice(frontMatter[0].length) : body);
  const excluded: [number, number][] = [];
  markdownLanguage.parser.parse(source).iterate({ enter({ name, from, to }) {
    if (["FencedCode", "CodeBlock", "InlineCode", "Link", "Image", "Autolink"].includes(name)) {
      excluded.push([from, to]);
      return false;
    }
  } });
  let range = 0;
  for (const match of source.matchAll(/(?:^|[\s([{])#([\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*)/gu)) {
    const position = match.index + match[0].indexOf("#");
    while (excluded[range] && excluded[range][1] <= position) range++;
    if (!excluded[range] || excluded[range][0] > position) addTag(match[1]);
  }
  return { tags, properties };
}
