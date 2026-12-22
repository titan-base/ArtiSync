import type { Root, RootContent } from "hast";

export function markdownTableBreaks() {
  return (tree: Root) => {
    function visit(node: RootContent, inCell = false): RootContent {
      if (inCell && node.type === "raw" && /^<br\s*\/?>$/i.test(node.value)) {
        return { type: "element", tagName: "br", properties: {}, children: [] };
      }
      if (node.type === "element") {
        const cell = inCell || node.tagName === "td" || node.tagName === "th";
        node.children = node.children.map((child) => visit(child, cell)) as typeof node.children;
      }
      return node;
    }
    tree.children = tree.children.map((node) => visit(node));
  };
}
