import { isMap, parseDocument } from "yaml";

export type PropertyValue = string | number | boolean | null | string[];

export function updateMarkdownProperty(source: string, key: string, value: PropertyValue | undefined) {
  const yaml = parseDocument(source, { uniqueKeys: true });
  if (yaml.errors.length || (yaml.contents && !isMap(yaml.contents))) return;
  if (value === undefined) yaml.delete(key);
  else yaml.set(key, value);
  if (isMap(yaml.contents) && yaml.contents.items.length === 0) return "";
  return yaml.toString().replace(/\r?\n$/, "");
}
