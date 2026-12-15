import { useState } from "react";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { updateMarkdownProperty, type PropertyValue } from "../markdown/markdown-property";

export function MarkdownProperties({ source, onChange }: { source: string; onChange?: (value: string) => void }) {
  const yaml = parseDocument(source, { uniqueKeys: true });
  const [name, setName] = useState("");
  const [kind, setKind] = useState("text");
  const [error, setError] = useState("");
  if (yaml.errors.length || (yaml.contents && !isMap(yaml.contents))) {
    return <p role="status" className="text-sm text-rose-700">YAML プロパティの構文を確認してください。</p>;
  }
  const items = isMap(yaml.contents) ? yaml.contents.items : [];

  function write(key: string, value: PropertyValue | undefined) {
    const next = updateMarkdownProperty(source, key, value);
    if (next !== undefined) onChange?.(next);
  }

  function renderListEditor(key: string, list: string[]) {
    if (!list.some((token) => /[\r\n]/.test(token))) {
      const initial = list.join("\n");
      return <textarea aria-label={key} key={JSON.stringify(list)} defaultValue={initial} rows={Math.max(1, list.length)}
        onBlur={(event) => {
          if (event.target.value === initial) return;
          const next = event.target.value.split("\n").map((line) => line.trim()).filter(Boolean);
          if (JSON.stringify(next) !== JSON.stringify(list)) write(key, next);
        }} className="w-full rounded border border-slate-200 px-2 py-1" />;
    }

    return <>
      {list.map((token, index) => (
        <div key={index} className="flex items-start gap-1">
          <textarea aria-label={`${key} ${index + 1}`} key={token} defaultValue={token}
            rows={Math.min(8, Math.max(2, token.split(/\r\n?|\n/).length))}
            onBlur={(event) => {
              const next = event.target.value;
              if (next === token.replace(/\r\n?/g, "\n")) return;
              write(key, list.map((entry, i) => i === index ? next : entry));
            }} className="min-w-0 flex-1 rounded border border-slate-200 px-2 py-1" />
          <button type="button" aria-label={`${key} ${index + 1}を削除`}
            onClick={() => write(key, list.filter((_, i) => i !== index))}
            className="rounded px-2 py-1 text-slate-500 hover:bg-rose-50">×</button>
        </div>
      ))}
      <button type="button" aria-label={`${key}に項目を追加`} onClick={() => write(key, [...list, ""])}
        className="rounded px-2 py-1 text-violet-700 hover:bg-violet-50">項目を追加</button>
    </>;
  }

  return (
    <section aria-label="文書のプロパティ" className="space-y-2">
      <h2 className="text-sm font-semibold text-slate-600">プロパティ</h2>
      <dl className="divide-y divide-slate-200">
        {items.map((item) => {
          if (!isScalar(item.key) || typeof item.key.value !== "string") return null;
          const key = item.key.value;
          const value = item.value;
          const scalar = isScalar(value) ? value.value : undefined;
          const list = isSeq(value) && value.items.every((entry) => isScalar(entry) && typeof entry.value === "string")
            ? value.items.map((entry) => String(isScalar(entry) ? entry.value : "")) : undefined;
          const editableText = scalar === null || typeof scalar === "string" || typeof scalar === "number";
          return (
            <div key={key} className="grid grid-cols-[minmax(5rem,1fr)_minmax(0,2fr)_auto] items-center gap-2 py-2 text-sm">
              <dt className="break-words font-medium text-slate-600">{key}</dt>
              <dd className="min-w-0">
                {typeof scalar === "boolean" ? (
                  <input type="checkbox" aria-label={key} checked={scalar} disabled={!onChange}
                    onChange={(event) => write(key, event.target.checked)} className="accent-violet-700" />
                ) : list ? (
                  <div className="space-y-1">
                    <ul className="flex flex-wrap gap-1">{list.map((token, index) => <li key={`${index}:${token}`}
                      className="min-w-0 rounded-full bg-violet-50 px-2 py-0.5 whitespace-pre-wrap break-words text-violet-700">{token.replace(/\r\n?/g, "\n")}</li>)}</ul>
                    {onChange && renderListEditor(key, list)}
                  </div>
                ) : typeof scalar === "string" && /[\r\n]/.test(scalar) && onChange ? (
                  <textarea aria-label={key} key={scalar} defaultValue={scalar}
                    rows={Math.min(8, Math.max(2, scalar.split(/\r\n?|\n/).length))}
                    onBlur={(event) => {
                      const next = event.target.value;
                      if (next !== scalar.replace(/\r\n?/g, "\n")) write(key, next);
                    }} className="w-full rounded border border-slate-200 px-2 py-1" />
                ) : editableText && onChange ? (
                  <input aria-label={key} type={typeof scalar === "number" ? "number" : "text"} key={String(scalar)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
                    }}
                    defaultValue={scalar ?? ""} onBlur={(event) => {
                      if (event.target.validity.badInput) {
                        event.target.value = String(scalar ?? "");
                        return;
                      }
                      const next = event.target.value;
                      if (next === String(scalar ?? "")) return;
                      if (typeof scalar === "number" && next !== "") {
                        const parsed = Number(next);
                        if (Number.isFinite(parsed)) write(key, parsed);
                      } else {
                        write(key, typeof scalar === "number" ? null : next);
                      }
                    }} className="w-full rounded border border-slate-200 px-2 py-1" />
                ) : <span className="whitespace-pre-wrap break-words">{editableText ? String(scalar ?? "").replace(/\r\n?/g, "\n") : "複合値"}</span>}
              </dd>
              {onChange && <button type="button" aria-label={`${key}を削除`} onClick={() => write(key, undefined)}
                className="rounded px-2 py-1 text-slate-500 hover:bg-rose-50">×</button>}
            </div>
          );
        })}
      </dl>
      {onChange && (
        <form className="flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault();
          const key = name.trim();
          if (!key) return;
          if (yaml.has(key)) { setError("同じ名前のプロパティがあります。"); return; }
          const initial = key === "tags" || key === "aliases" || kind === "list" ? []
            : kind === "checkbox" ? false : kind === "number" ? 0 : "";
          write(key, initial);
          setName("");
          setError("");
        }}>
          <input value={name} aria-label="新しいプロパティ名" placeholder="プロパティ名" onChange={(event) => setName(event.target.value)}
            className="min-w-0 rounded border border-slate-300 px-2 py-1 text-sm" />
          <select aria-label="プロパティの種類" value={kind} onChange={(event) => setKind(event.target.value)}
            className="rounded border border-slate-300 px-2 py-1 text-sm">
            <option value="text">テキスト</option>
            <option value="number">数値</option>
            <option value="checkbox">チェックボックス</option>
            <option value="list">リスト</option>
          </select>
          <button type="submit" className="rounded px-2 text-sm text-violet-700">追加</button>
          {error && <p role="alert" className="basis-full text-xs text-rose-700">{error}</p>}
        </form>
      )}
    </section>
  );
}
