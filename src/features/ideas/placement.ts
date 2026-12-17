export const width = 216;
const stepX = width + 24;

type Content = { title?: string; body?: string; category?: string; measuredHeight?: number };

export function cardHeight({ title = "", body, category, measuredHeight }: Content) {
  if (measuredHeight) return measuredHeight;
  // 初回描画までは保守的に見積もり、描画後はReact Flowの実測値を使う。
  const titleHeight = 28 + Math.max(1, Math.ceil(title.length / 12)) * 20;
  return titleHeight + (body?.trim() ? 36 : 0) + (category ? 22 : 0);
}

type Point = { x: number; y: number };

// 詳細を除いた表示領域に収める。収まっている軸は動かさない。
export function revealCard(view: Point & { zoom: number }, card: Point & { width: number; height: number },
  area: { width: number; height: number }) {
  const margin = 16;
  const minZoom = Math.min(view.zoom, 0.5);
  const zoom = Math.max(minZoom, Math.min(view.zoom,
    (area.width - margin * 2) / card.width, (area.height - margin * 2) / card.height));
  function axis(offset: number, position: number, size: number, limit: number) {
    const start = position * view.zoom + offset;
    const max = Math.max(margin, limit - size * zoom - margin);
    if (zoom === view.zoom && start >= margin && start <= max) return offset;
    return Math.max(margin, Math.min(start, max)) - position * zoom;
  }
  return {
    x: axis(view.x, card.x, card.width, area.width),
    y: axis(view.y, card.y, card.height, area.height),
    zoom,
  };
}

// 中心から右、下、左、上の順に一周ずつ広げる。
function* spiral(origin: Point, stepY: number) {
  let { x, y } = origin;
  yield { x, y };
  for (let length = 1; ; length++) {
    const direction = length % 2 ? 1 : -1;
    for (let i = 0; i < length; i++) {
      x += direction * stepX;
      yield { x, y };
    }
    for (let i = 0; i < length; i++) {
      y += direction * stepY;
      yield { x, y };
    }
  }
}

export function nextPosition(
  nodes: readonly (Point & Content)[], start: Point, end: Point, title = "",
  random?: () => number,
) {
  const height = cardHeight({ title });
  const stepY = height + 24;
  const visible = ({ x, y }: Point, h: number) =>
    x >= start.x && y >= start.y && x + width <= end.x && y + h <= end.y;
  const available = (point: Point) => !nodes.some(n =>
    Math.abs(n.x - point.x) < width + 16 &&
    n.y < point.y + height + 16 && point.y < n.y + cardHeight(n) + 16);

  // 連続投稿は自由な座標を試し、混雑時は通常の空き位置探索に戻す。
  if (random && visible(start, height)) {
    for (let i = 0; i < 64; i++) {
      const point = {
        x: start.x + random() * (end.x - start.x - width),
        y: start.y + random() * (end.y - start.y - height),
      };
      if (available(point)) return { point, pan: false };
    }
  }

  // 表示範囲が変わっても、見えている最初の投稿と行・列を揃える。
  const anchor = nodes.find(n => visible(n, Math.max(height, cardHeight(n)))) ?? {
    x: (start.x + end.x - width) / 2,
    y: (start.y + end.y - height) / 2,
  };
  const columns = Math.max(0, Math.floor((end.x - width - anchor.x) / stepX)
    + Math.floor((anchor.x - start.x) / stepX) + 1);
  const rows = Math.max(0, Math.floor((end.y - height - anchor.y) / stepY)
    + Math.floor((anchor.y - start.y) / stepY) + 1);
  let remaining = columns * rows;
  let outside: Point | undefined;
  for (const point of spiral(anchor, stepY)) {
    const inside = visible(point, height);
    if (inside) remaining--;
    if (available(point)) {
      if (inside) return { point, pan: false };
      outside ??= point;
    }
    if (outside && remaining <= 0) return { point: outside, pan: true };
  }
  throw new Error("配置位置が見つかりません");
}
