import { useEffect, useState } from "react";
import katex from "katex";
import { prepareMermaidSource } from "../markdown/mermaid/mermaid-source";

export function MathPreview({ source, block }: { source: string; block?: boolean }) {
  let html: string | undefined;
  try {
    html = katex.renderToString(source, {
      displayMode: block, output: "mathml", trust: false, throwOnError: true,
      maxExpand: 500, maxSize: 12,
    });
  } catch { /* Invalid input remains visible below. */ }
  return html ? <span className={block ? "block overflow-x-auto py-2 text-center" : "inline-block"}
    dangerouslySetInnerHTML={{ __html: html }} />
    : <code title="数式を表示できませんでした。" className="text-rose-700">{source}</code>;
}

let diagramId = 0;
let renderer: Promise<typeof import("mermaid")["default"]> | undefined;
let zenUmlRegistration: Promise<void> | undefined;

function getMermaid() {
  return renderer ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true });
    return mermaid;
  }).catch((error: unknown) => {
    renderer = undefined;
    throw error;
  });
}

async function renderMermaid(source: string) {
  const mermaid = await getMermaid();
  if (/(?:^|\n)[ \t]*zenuml(?=\s|$)/i.test(source)) {
    zenUmlRegistration ??= import("@mermaid-js/mermaid-zenuml")
      .then(({ default: zenUml }) => mermaid.registerExternalDiagrams([zenUml], { lazyLoad: true }))
      .catch((error: unknown) => {
        zenUmlRegistration = undefined;
        throw error;
      });
    await zenUmlRegistration;
  }
  return mermaid.render(`artisync-diagram-${++diagramId}`, source);
}

export function MermaidPreview({ source }: { source: string }) {
  const [result, setResult] = useState<{ source: string; image?: string; width?: number; error?: string }>();
  useEffect(() => {
    let canceled = false;
    if (source.length > 20_000) return;
    Promise.resolve().then(() => prepareMermaidSource(source)).then((diagram) => renderMermaid(diagram)
      .catch(() => { throw new Error("Mermaid の図を描画できませんでした。図種と構文を確認してください。"); }))
      .then(({ svg }) => {
        if (canceled) return;
        const dimensions = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement
          .getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
        const width = dimensions?.[2];
        setResult({
          source,
          image: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg),
          width: width && Number.isFinite(width) && width > 0 ? Math.ceil(width) : undefined,
        });
      })
      .catch((error: unknown) => {
        if (!canceled) setResult({ source, error: error instanceof Error ? error.message : "図を表示できませんでした。" });
      });
    return () => { canceled = true; };
  }, [source]);

  if (source.length > 20_000) return <p role="status" className="text-sm">図の入力が長すぎます。</p>;
  if (result?.source !== source) return <p role="status" className="text-sm">図を表示中…</p>;
  if (!result.image) return <p role="status" className="text-sm text-rose-700">{result.error}</p>;
  // The SVG is loaded as an image, so browsers disable scripts and external resource loads.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={result.image} alt="Mermaid 図" width={result.width} className="mx-auto h-auto max-w-full" />;
}
