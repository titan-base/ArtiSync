import type { Board } from "@/lib/ideas";

type Edge = Board["edges"][number];

export function linked(edges: Edge[], source: string, target: string) {
  return source === target || edges.some(e =>
    (e.source === source && e.target === target) ||
    (e.bidirectional && e.source === target && e.target === source));
}

export function connect(edges: Edge[], next: Edge): Edge[] {
  if (linked(edges, next.source, next.target)) return edges;
  const reverse = edges.find(e => e.source === next.target && e.target === next.source);
  return reverse
    ? edges.map(e => e === reverse ? { ...e, bidirectional: true } : e)
    : [...edges, next];
}
