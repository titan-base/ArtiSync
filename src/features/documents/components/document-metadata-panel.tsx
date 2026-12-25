import { useMemo, useState } from "react";
import type { DocumentListing, DocumentSummary } from "@/server/domain/documents/documents";
import { documentMetadata } from "../markdown/document-metadata";
import { entryPath } from "../navigation/document-navigation";
import { documentOutgoingLinks, unlinkedMentionFinder } from "../markdown/markdown-extensions";
import { DocumentLink } from "./document-link";

export function DocumentOutgoingLinks({ id, body, entries, onOpen, onChange }: {
  id: string;
  body: string;
  entries: DocumentListing[];
  onOpen: (target: string) => boolean;
  onChange?: (body: string) => void;
}) {
  const { wiki, external } = useMemo(() => documentOutgoingLinks(body), [body]);
  const findMention = useMemo(() => unlinkedMentionFinder(body), [body]);
  const [error, setError] = useState("");
  const [mentionLimit, setMentionLimit] = useState(20);
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const key = entry.title.normalize().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const mentions: { title: string; from: number; to: number }[] = [];
  for (const entry of entries) {
    if (mentions.length > mentionLimit) break;
    if (entry.id === id || counts.get(entry.title.normalize().toLowerCase()) !== 1) continue;
    const match = findMention(entry.title);
    if (match) mentions.push({ title: entry.title, ...match });
  }
  return (
    <div className="space-y-3 text-sm">
      {!wiki.size && !external.size && <p className="text-slate-600">この文書にリンクはありません。</p>}
      {wiki.size > 0 && <section aria-label="文書リンク">
        <h3 className="font-semibold">文書リンク</h3>
        <ul>{[...wiki].map(([target, label]) => <li key={target}>
          <button type="button" onClick={() => setError(onOpen(target) ? "" : `「${target}」を開けませんでした。`)}
            title={target} className="w-full break-words rounded px-2 py-1 text-left text-violet-800 hover:bg-violet-100">{label}</button>
        </li>)}</ul>
      </section>}
      {external.size > 0 && <section aria-label="外部リンク">
        <h3 className="font-semibold">外部リンク</h3>
        <ul>{[...external].map(url => <li key={url}>
          <a href={url} target="_blank" rel="noopener noreferrer" className="block break-all px-2 py-1 text-violet-800 underline">{url}</a>
        </li>)}</ul>
      </section>}
      <section aria-label="リンクのない言及">
        <h3 className="font-semibold">リンクのない言及</h3>
        {mentions.length ? <ul>{mentions.slice(0, mentionLimit).map(({ title, from, to }) => <li key={title}>
          <button type="button" disabled={!onChange} onClick={() => onChange?.(body.slice(0, from) + `[[${title}]]` + body.slice(to))}
            className="block w-full break-words px-2 py-1 text-left text-violet-800 hover:bg-violet-100">「{title}」をリンクにする</button>
        </li>)}</ul> : <p className="text-xs text-slate-600">文書名の言及はありません。</p>}
        {mentions.length > mentionLimit && <button type="button" onClick={() => setMentionLimit(previous => previous + 20)}
          className="px-2 py-1 text-violet-800 underline">さらに表示</button>}
      </section>
      {error && <p role="status" className="text-rose-700">{error}</p>}
    </div>
  );
}

export function DocumentProjectMetadata({ entries, mode, onSelectDocument }: {
  entries: DocumentListing[];
  mode: "tags" | "properties";
  onSelectDocument?: (entry: DocumentSummary) => void;
}) {
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("name");
  const [nested, setNested] = useState(true);
  const groups = useMemo(() => {
    const result = new Map<string, { kinds: Set<string>; documents: Map<string, DocumentListing> }>();
    for (const entry of entries) {
      if (entry.body === undefined) continue;
      const metadata = documentMetadata(entry.body);
      const items = mode === "properties" ? metadata.properties : [...metadata.tags].map(tag => [tag, ""] as const);
      for (const [label, kind] of items) {
        const labels = mode === "tags" && nested ? label.split("/").map((_, index, all) => all.slice(0, index + 1).join("/")) : [label];
        for (const name of labels) {
          const group = result.get(name) ?? { kinds: new Set<string>(), documents: new Map<string, DocumentListing>() };
          if (kind) group.kinds.add(kind);
          group.documents.set(entry.id, entry);
          result.set(name, group);
        }
      }
    }
    return result;
  }, [entries, mode, nested]);
  const items = [...groups].filter(([name]) => name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort(([a, ag], [b, bg]) => (order === "count" ? bg.documents.size - ag.documents.size : 0) || a.localeCompare(b, "ja"));
  return (
    <div className="space-y-2 text-sm">
      <input type="search" aria-label={mode === "tags" ? "タグを絞り込む" : "プロパティを絞り込む"} placeholder="名前で絞り込む"
        value={query} onChange={event => setQuery(event.target.value)} className="w-full rounded border border-slate-300 bg-white p-1.5" />
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="並べ替え" value={order} onChange={event => setOrder(event.target.value)} className="rounded border bg-white p-1">
          <option value="name">名前順</option><option value="count">使用数順</option>
        </select>
        {mode === "tags" && <label><input type="checkbox" checked={nested} onChange={event => setNested(event.target.checked)} /> 階層を表示</label>}
      </div>
      {items.map(([name, group]) => (
        <details key={name} className="rounded border border-slate-200 bg-white px-2 py-1"
          style={{ marginInlineStart: nested && mode === "tags" && order === "name" ? Math.min(5, name.split("/").length - 1) * 8 : undefined }}>
          <summary className="cursor-pointer break-all">{mode === "tags" ? "#" : ""}{name} <span className="text-xs text-slate-500">{group.documents.size} 件</span>
            {group.kinds.size > 0 && <span className="ml-2 text-xs text-slate-600">{[...group.kinds].join("・")}</span>}
          </summary>
          <ul>{[...group.documents.values()].map(entry => <li key={entry.id}>
            <DocumentLink href={entryPath(entry.id)} onSelectDocument={onSelectDocument ? () => onSelectDocument(entry) : undefined} className="block break-words rounded px-2 py-1 text-violet-800 hover:bg-violet-100">{entry.title}</DocumentLink>
          </li>)}</ul>
        </details>
      ))}
      {!items.length && <p className="text-slate-600">一致する項目がありません。</p>}
    </div>
  );
}
