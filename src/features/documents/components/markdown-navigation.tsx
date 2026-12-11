import { useMemo, useState } from "react";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { headingLabel, markdownFrontMatter } from "../markdown/markdown-embedded-content";

export function MarkdownNavigation({ body, mode, onJump }: {
  body: string;
  mode: "search" | "outline";
  onJump: (from: number, to?: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(-1);
  const matches = useMemo(() => query
    ? Array.from(body.matchAll(new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu")))
    : [], [body, query]);
  const headings = useMemo(() => {
    if (mode !== "outline") return [];
    const items: Array<{ from: number; label: string; level: number }> = [];
    const offset = markdownFrontMatter(body)?.[0].length ?? 0;
    const markdown = body.slice(offset);
    markdownLanguage.parser.parse(markdown).iterate({
      enter({ name, from, to }) {
        const level = /^(?:ATX|Setext)Heading([1-6])$/.exec(name)?.[1];
        if (!level) return;
        const label = headingLabel(markdown.slice(from, to));
        if (label) items.push({ from: from + offset, label, level: Number(level) });
      },
    });
    return items;
  }, [body, mode]);

  function find(direction: number) {
    if (!matches.length) return;
    const next = current < 0 && direction < 0 ? matches.length - 1 : (current + direction + matches.length) % matches.length;
    const match = matches[next];
    setCurrent(next);
    onJump(match.index, match.index + match[0].length);
  }

  return mode === "search" ? (
    <form aria-label="文書内検索" className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm"
      onSubmit={(event) => { event.preventDefault(); find(1); }}>
      <input autoFocus type="search" aria-label="文書内の検索語" placeholder="文書内を検索" value={query}
        onKeyDown={(event) => { if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); find(-1); } }}
        onChange={(event) => { setQuery(event.target.value); setCurrent(-1); }}
        className="min-w-0 grow rounded border border-slate-300 bg-white px-2 py-1" />
      {query && <span role="status">{matches.length ? `${current + 1} / ${matches.length}` : "一致なし"}</span>}
      <button type="button" onClick={() => find(-1)} disabled={!matches.length} className="px-2 disabled:opacity-50">前へ</button>
      <button type="submit" disabled={!matches.length} className="px-2 disabled:opacity-50">次へ</button>
    </form>
  ) : (
    <nav aria-label="目次" className="text-sm">
      {headings.length ? (
        <ul className="space-y-0.5">{headings.map((heading) => (
          <li key={heading.from} style={{ paddingInlineStart: `${(heading.level - 1) * 0.75}rem` }}>
            <button type="button" onClick={() => onJump(heading.from)} className="block w-full break-words rounded px-2 py-1 text-left text-slate-700 hover:bg-violet-100">{heading.label}</button>
          </li>
        ))}</ul>
      ) : <p className="text-slate-500">見出しがありません。</p>}
    </nav>
  );
}
