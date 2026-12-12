import { useMemo } from "react";
import { diffLines } from "diff";
import type { DocumentContent } from "@/server/domain/documents/documents";
import { MarkdownPreview, splitMarkdownPreview } from "./markdown-preview";

function withFinalNewline(markdown: string) {
  return markdown && !markdown.endsWith("\n") ? `${markdown}\n` : markdown;
}

function comparePreviews(beforeBody: string, afterBody: string) {
  const before = splitMarkdownPreview(beforeBody);
  const after = splitMarkdownPreview(afterBody);
  const changes = diffLines(withFinalNewline(before.markdown), withFinalNewline(after.markdown), { timeout: 100, stripTrailingCr: true });
  if (!changes) return undefined;

  const removed = new Set<number>();
  const added = new Set<number>();
  let oldLine = 1;
  let newLine = 1;
  const removedBlank: number[] = [];
  const addedBlank: number[] = [];
  for (const change of changes) {
    const count = change.count ?? 0;
    if (change.removed) {
      for (let offset = 0; offset < count; offset++) removed.add(oldLine + offset);
    }
    if (change.added) {
      for (let offset = 0; offset < count; offset++) added.add(newLine + offset);
    }
    if (change.added || change.removed) {
      const lines = change.value.replace(/\n$/, "").split("\n");
      lines.forEach((line, offset) => {
        if (!line.trim()) {
          if (change.added) addedBlank.push(newLine + offset);
          else removedBlank.push(oldLine + offset);
        }
      });
    }
    if (!change.added) oldLine += count;
    if (!change.removed) newLine += count;
  }
  const propertiesChanged = before.properties !== after.properties;
  return {
    removed, added,
    removedBlank, addedBlank,
    removedProperties: propertiesChanged && before.properties !== undefined,
    addedProperties: propertiesChanged && after.properties !== undefined,
  };
}

export function DocumentDiff({ before, after }: { before?: DocumentContent; after: DocumentContent }) {
  const beforeBody = before?.body ?? "";
  const beforeTitle = before?.title ?? "";
  const result = useMemo(() => comparePreviews(beforeBody, after.body), [beforeBody, after.body]);
  if (beforeBody === after.body && beforeTitle === after.title) return <p className="text-sm text-slate-600">変更はありません。</p>;

  const titleChanged = beforeTitle !== after.title;
  const showBefore = Boolean(result && (result.removed.size || result.removedProperties));
  const showAfter = Boolean(result && (result.added.size || result.addedProperties));
  return (
    <div className="space-y-3">
      {titleChanged && <div className="break-words text-sm">
        {beforeTitle && <p className="bg-rose-100 px-2 py-1 text-rose-950">− {beforeTitle}</p>}
        <p className="bg-emerald-100 px-2 py-1 text-emerald-950">+ {after.title}</p>
      </div>}
      {result && showBefore && <section aria-label="変更前・削除" className="rounded-md border border-rose-200 bg-white">
        <h4 className="border-b border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-900">− 変更前・削除</h4>
        {result.removedBlank.length > 0 && <p className="bg-rose-100 px-3 py-1 text-xs text-rose-950">
          空行を {result.removedBlank.length} 行削除（本文 {result.removedBlank.slice(0, 5).join("、")} 行目{result.removedBlank.length > 5 ? "ほか" : ""}）
        </p>}
        <MarkdownPreview body={beforeBody} changes={{ kind: "removed", lines: result.removed, properties: result.removedProperties }} />
      </section>}
      {result && showAfter && <section aria-label="変更後・追加" className="rounded-md border border-emerald-200 bg-white">
        <h4 className="border-b border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">+ 変更後・追加</h4>
        {result.addedBlank.length > 0 && <p className="bg-emerald-100 px-3 py-1 text-xs text-emerald-950">
          空行を {result.addedBlank.length} 行追加（本文 {result.addedBlank.slice(0, 5).join("、")} 行目{result.addedBlank.length > 5 ? "ほか" : ""}）
        </p>}
        <MarkdownPreview body={after.body} changes={{ kind: "added", lines: result.added, properties: result.addedProperties }} />
      </section>}
      {beforeBody !== after.body && <p className="text-sm text-slate-600" hidden={showBefore || showAfter}>
        {result ? "プレビューに表示される本文に変更はありません。" : "変更量が多いため、この差分を表示できません。"}
      </p>}
    </div>
  );
}
