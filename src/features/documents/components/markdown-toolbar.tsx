import type { ReactNode } from "react";
import { mermaidTemplates } from "../markdown/mermaid/mermaid-templates";

export type MarkdownTool = {
  label: string;
  before: string;
  after: string;
  sample: string;
  placement?: "line" | "block";
  insertAfterSelection?: boolean;
};

export const primaryTools = {
  bold: { label: "太字", before: "**", after: "**", sample: "太字" },
  italic: { label: "斜体", before: "*", after: "*", sample: "斜体" },
  strike: { label: "取り消し線", before: "~~", after: "~~", sample: "取り消し線" },
  highlight: { label: "ハイライト", before: "==", after: "==", sample: "ハイライト" },
  link: { label: "リンク", before: "[", after: "](https://example.com)", sample: "リンク名" },
  bullet: { label: "箇条書き", before: "- ", after: "", sample: "項目", placement: "line" },
  task: { label: "タスク", before: "- [ ] ", after: "", sample: "項目", placement: "line" },
} satisfies Record<string, MarkdownTool>;

const extraTools: MarkdownTool[] = [
  { label: "番号付きリスト", before: "1. ", after: "", sample: "項目", placement: "line" },
  { label: "引用", before: "> ", after: "", sample: "引用文", placement: "line" },
  { label: "コールアウト", before: "> [!note]\n> ", after: "", sample: "内容", placement: "block" },
  { label: "インラインコード", before: "`", after: "`", sample: "code" },
  { label: "コードブロック", before: "```\n", after: "\n```", sample: "code", placement: "block" },
  { label: "表", before: "", after: "", sample: "| 項目 | 内容 |\n| --- | --- |\n| | |", placement: "block" },
  { label: "区切り線", before: "", after: "", sample: "---", placement: "block" },
  { label: "Wikiリンク", before: "[[", after: "]]", sample: "文書名" },
  { label: "埋め込み記法", before: "![[", after: "]]", sample: "文書名" },
  { label: "画像記法", before: "![", after: "](https://example.com/image.png)", sample: "代替テキスト" },
  { label: "脚注参照", before: "[^", after: "]", sample: "note" },
  { label: "脚注定義", before: "[^note]: ", after: "", sample: "脚注の内容", placement: "block" },
  { label: "コメント", before: "%%", after: "%%", sample: "コメント" },
  { label: "インライン数式記法", before: "$", after: "$", sample: "a^2+b^2=c^2" },
  { label: "数式ブロック記法", before: "$$\n", after: "\n$$", sample: "a^2+b^2=c^2", placement: "block" },
  { label: "Mermaid 記法", before: "```mermaid\n", after: "\n```", sample: "flowchart LR\n  A --> B", placement: "block" },
];

export function formatSelection(source: string, start: number, end: number, tool: MarkdownTool) {
  if (tool.insertAfterSelection) start = end;
  if (tool.placement === "line") {
    const from = start === 0 ? 0 : source.lastIndexOf("\n", start - 1) + 1;
    const selectedEnd = end > start && source[end - 1] === "\n" ? end - 1 : end;
    const nextBreak = source.indexOf("\n", selectedEnd);
    const to = nextBreak < 0 ? source.length : nextBreak;
    const original = source.slice(from, to);
    const insert = (original || tool.sample).split("\n").map((line, index) => {
      const prefix = tool.before === "1. " ? `${index + 1}. ` : tool.before;
      return prefix + (prefix.startsWith("#") ? line.replace(/^#{1,6}[ \t]+/, "") : line);
    }).join("\n");
    return { from, to, insert, selection: [from + insert.length, from + insert.length] as const };
  }

  const selected = source.slice(start, end) || tool.sample;
  const head = source.slice(0, start);
  const tail = source.slice(end);
  const leading = tool.placement === "block" && head && !head.endsWith("\n\n")
    ? (head.endsWith("\n") ? "\n" : "\n\n")
    : "";
  const trailing = tool.placement === "block" && tail && !tail.startsWith("\n\n")
    ? (tail.startsWith("\n") ? "\n" : "\n\n") : "";
  const prefix = leading + tool.before;
  const selectionStart = start + prefix.length;
  return {
    from: start,
    to: end,
    insert: prefix + selected + tool.after + trailing,
    selection: [selectionStart, selectionStart + selected.length] as const,
  };
}

export function MarkdownToolbar({ onApply, children }: { onApply: (tool: MarkdownTool) => void; children?: ReactNode }) {
  const toolButton = (tool: MarkdownTool) => (
    <button type="button" key={tool.label} onMouseDown={(event) => event.preventDefault()} onClick={() => onApply(tool)}
      className="rounded px-2 py-1 text-left text-xs font-medium text-slate-600 hover:bg-violet-50 hover:text-violet-800">
      {tool.label}
    </button>
  );

  return (
    <div role="group" aria-label="Markdown 書式" className="flex flex-wrap items-center gap-1 border-b border-slate-200 px-4 py-2">
      <select aria-label="見出しのレベル" value="" onChange={(event) => {
        const level = Number(event.target.value);
        if (level) onApply({ label: "見出し", before: "#".repeat(level) + " ", after: "", sample: "見出し", placement: "line" });
      }} className="rounded bg-white px-2 py-1 text-xs text-slate-700">
        <option value="">見出し</option>
        {[1, 2, 3, 4, 5, 6].map((level) => <option key={level} value={level}>見出し {level}</option>)}
      </select>
      {Object.values(primaryTools).map(toolButton)}
      <details className="relative">
        <summary className="cursor-pointer rounded px-2 py-1 text-xs text-slate-700 hover:bg-slate-100">挿入</summary>
        <div className="absolute z-10 mt-1 grid w-44 rounded-lg border border-slate-200 bg-white p-1 shadow-md"
          onClick={(event) => {
            if (event.target instanceof HTMLButtonElement) event.currentTarget.closest("details")?.removeAttribute("open");
          }}>
          {extraTools.map(toolButton)}
        </div>
      </details>
      <select aria-label="Mermaid の図種" value="" onChange={(event) => {
        if (!event.target.value) return;
        const template = mermaidTemplates[Number(event.target.value)];
        if (template) onApply({
          label: template.label, before: "```mermaid\n", after: "\n```",
          sample: template.source, placement: "block", insertAfterSelection: true,
        });
      }} className="rounded bg-white px-2 py-1 text-xs text-slate-700">
        <option value="">Mermaid 図種</option>
        {mermaidTemplates.map(({ label }, index) => <option key={label} value={index}>{label}</option>)}
      </select>
      {children}
    </div>
  );
}

