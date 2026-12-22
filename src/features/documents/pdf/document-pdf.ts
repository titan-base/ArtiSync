const margin = 14;
const contentWidth = 210 - 2 * margin;
const contentHeight = 297 - 2 * margin;
const pixelRatio = 1.5;

export async function renderDocumentPdf(source: HTMLElement, title: string, signal: AbortSignal) {
  const [{ toSvg }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);
  await source.ownerDocument.fonts.ready;
  signal.throwIfAborted();
  const bounds = source.getBoundingClientRect();
  const width = Math.ceil(bounds.width);
  const height = Math.ceil(bounds.height);
  if (!width || !height) throw new Error("空の PDF 画像です。");
  const breaks = [...source.querySelectorAll("p, h1, h2, h3, li, tr, pre, blockquote, img")]
    .map(block => Math.ceil(block.getBoundingClientRect().bottom - bounds.top))
    .filter(position => position > 0 && position < height)
    .sort((a, b) => a - b);
  const dataUrl = await toSvg(source, { width, height, backgroundColor: "#ffffff", skipFonts: true });
  signal.throwIfAborted();
  const snapshot = new DOMParser().parseFromString(decodeURIComponent(dataUrl.split(",", 2)[1]), "image/svg+xml");
  const content = snapshot.querySelector("foreignObject");
  if (!content) throw new Error("PDF の表示内容を取得できませんでした。");
  // Preserve the original layout while each SVG viewport paints only one page.
  content.setAttribute("width", String(width));
  content.setAttribute("height", String(height));
  const serialized = new XMLSerializer().serializeToString(content);
  const page = source.ownerDocument.createElement("canvas");
  page.width = Math.ceil(width * pixelRatio);
  const context = page.getContext("2d");
  if (!context) throw new Error("PDF を描画できません。");
  const pdf = new jsPDF({ format: "a4", unit: "mm", compress: true });
  pdf.setProperties({ title });
  const pageHeight = Math.floor(width * contentHeight / contentWidth);
  let start = 0;
  let breakIndex = 0;
  while (start < height) {
    signal.throwIfAborted();
    const limit = Math.min(start + pageHeight, height);
    while (breakIndex < breaks.length && breaks[breakIndex] <= limit) breakIndex++;
    const lastBreak = breaks[breakIndex - 1];
    const end = limit < height && lastBreak > start + pageHeight * 0.75 ? lastBreak : limit;
    const sliceHeight = end - start;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${sliceHeight}" viewBox="0 ${start} ${width} ${sliceHeight}">${serialized}</svg>`;
    const image = source.ownerDocument.createElement("img");
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    signal.throwIfAborted();
    page.height = Math.ceil(sliceHeight * pixelRatio);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, page.width, page.height);
    context.drawImage(image, 0, 0, page.width, page.height);
    if (start > 0) pdf.addPage();
    pdf.addImage(page.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, contentWidth, sliceHeight * contentWidth / width);
    start = end;
  }
  return pdf.output("blob");
}
