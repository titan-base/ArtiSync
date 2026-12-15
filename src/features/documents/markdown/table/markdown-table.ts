import { syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";

type Cell = { from: number; to: number; text: string };
type TableNode = ReturnType<typeof syntaxTree>["topNode"];
export type MarkdownTable = NonNullable<ReturnType<typeof readMarkdownTable>>;
export type TableAction = "next" | "previous" | "pad-row" | "add-row" | "delete-row" | "add-column" | "delete-column"
  | "add-row-above" | "duplicate-row" | "move-row-up" | "move-row-down"
  | "add-column-left" | "duplicate-column" | "move-column-left" | "move-column-right"
  | "sort-ascending" | "sort-descending" | "align-left" | "align-center" | "align-right";

const tableCollator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

export function markdownTableCellChange(state: EditorState, from: number, to: number, value: string) {
  const before = from > 0 && state.sliceDoc(from - 1, from) === "|" ? " " : "";
  const after = state.sliceDoc(to, to + 1) === "|" ? " " : "";
  return { from, to, insert: before + value + after, contentFrom: from + before.length };
}

export function readMarkdownTable(state: EditorState, table: TableNode) {
  if (table.name !== "Table" || table.parent?.name !== "Document") return;

  const delimiter = table.getChild("TableDelimiter");
  if (!delimiter) return;
  const alignment = state.sliceDoc(delimiter.from, delimiter.to).split("|").map((value) => value.trim()).filter(Boolean);
  const nodes = [...table.getChildren("TableHeader"), ...table.getChildren("TableRow")];
  const rows = nodes.map((node) => {
    const separators = node.getChildren("TableDelimiter");
    const boundaries = separators.map((separator, index) => ({ from: separators[index - 1]?.to ?? node.from, to: separator.from }));
    boundaries.push({ from: separators.at(-1)?.to ?? node.from, to: node.to });
    if (separators[0]?.from === node.from) boundaries.shift();
    if (separators.at(-1)?.to === node.to) boundaries.pop();
    return boundaries.map(({ from, to }) => {
      const raw = state.sliceDoc(from, to);
      const text = raw.trim();
      const start = text ? from + raw.indexOf(text) : Math.min(from + 1, to);
      return { from: start, to: start + text.length, text };
    });
  });
  return { from: table.from, to: table.to, rows, alignment, nodes };
}

function tableAt(state: EditorState) {
  const position = state.selection.main.head;
  const tree = syntaxTree(state);
  let node = tree.resolve(position, 1);
  while (node.parent && node.name !== "Table") node = node.parent;
  if (node.name !== "Table") {
    node = tree.resolve(position, -1);
    while (node.parent && node.name !== "Table") node = node.parent;
  }
  const table = readMarkdownTable(state, node);
  if (!table) return;
  const row = table.nodes.findIndex((rowNode) => rowNode.from <= position && position <= rowNode.to);
  if (row < 0) return;
  const { rows } = table;
  if (!rows[row].length) return;
  const index = rows[row].findLastIndex((cell) => cell.from <= position);
  return { ...table, row, column: Math.max(0, index) };
}

export function canEditMarkdownTable(state: EditorState) {
  return Boolean(tableAt(state));
}

function selectCell(cell: Cell): TransactionSpec {
  return { selection: { anchor: cell.from, head: cell.to }, scrollIntoView: true };
}

export function editMarkdownTable(state: EditorState, action: TableAction): TransactionSpec | undefined {
  const table = tableAt(state);
  if (!table) return;
  return editMarkdownTableAt(table, table.row, table.column, action);
}

export function editMarkdownTableAt(table: MarkdownTable, row: number, column: number,
  action: TableAction, dropIndex?: number): TransactionSpec | undefined {
  const last = table.rows[row].length - 1;
  if (action === "previous") {
    if (column > 0) return selectCell(table.rows[row][column - 1]);
    for (let i = row - 1; i >= 0; i--) {
      const cell = table.rows[i].at(-1);
      if (cell) return selectCell(cell);
    }
    return;
  }
  if (action === "next") {
    if (column < last) return selectCell(table.rows[row][column + 1]);
    for (let i = row + 1; i < table.rows.length; i++) {
      const cell = table.rows[i][0];
      if (cell) return selectCell(cell);
    }
  }

  const width = table.rows.reduce((count, cells) => Math.max(count, cells.length), table.alignment.length);
  const rows = table.rows.map((cells) => Array.from({ length: width }, (_, index) => cells[index]?.text ?? ""));
  const alignment = Array.from({ length: width }, (_, index) => table.alignment[index] || "---");
  if (action === "add-row" || action === "next") {
    rows.splice(++row, 0, Array<string>(width).fill(""));
    if (action === "next") column = 0;
  } else if (action === "add-row-above" || action === "duplicate-row") {
    const values = action === "duplicate-row" ? rows[row].slice() : Array<string>(width).fill("");
    row = action === "duplicate-row" ? row + 1 : Math.max(1, row);
    rows.splice(row, 0, values);
  } else if (action === "move-row-up" || action === "move-row-down") {
    const destination = dropIndex ?? row + (action === "move-row-up" ? -1 : 1);
    if (row === 0 || destination < 1 || destination >= rows.length) return;
    rows.splice(destination, 0, rows.splice(row, 1)[0]);
    row = destination;
  } else if (action === "delete-row") {
    if (row === 0) return;
    rows.splice(row, 1);
    row = Math.min(row, rows.length - 1);
  } else if (action === "add-column" || action === "add-column-left" || action === "duplicate-column") {
    const previous = column;
    if (action !== "add-column-left") column++;
    rows.forEach((cells) => cells.splice(column, 0, action === "duplicate-column" ? cells[previous] : ""));
    alignment.splice(column, 0, action === "duplicate-column" ? alignment[previous] : "---");
  } else if (action === "move-column-left" || action === "move-column-right") {
    const destination = dropIndex ?? column + (action === "move-column-left" ? -1 : 1);
    if (destination < 0 || destination >= width) return;
    for (const cells of [...rows, alignment]) cells.splice(destination, 0, cells.splice(column, 1)[0]);
    column = destination;
  } else if (action === "delete-column") {
    if (width < 2) return;
    rows.forEach((cells) => cells.splice(column, 1));
    alignment.splice(column, 1);
    column = Math.min(column, width - 2);
  } else if (action === "sort-ascending" || action === "sort-descending") {
    const direction = action === "sort-ascending" ? 1 : -1;
    const selected = rows[row];
    const sorted = rows.slice(1).sort((left, right) => direction * tableCollator.compare(left[column], right[column]));
    sorted.forEach((cells, index) => { rows[index + 1] = cells; });
    row = rows.indexOf(selected);
  } else if (action === "align-left" || action === "align-center" || action === "align-right") {
    alignment[column] = action === "align-left" ? ":---" : action === "align-center" ? ":---:" : "---:";
  }

  const serialize = (cells: string[]) => "| " + cells.join(" | ") + " |";
  const lines = rows.map(serialize);
  lines.splice(1, 0, serialize(alignment));
  const line = row === 0 ? 0 : row + 1;
  const start = table.from + lines.slice(0, line).reduce((length, text) => length + text.length + 1, 0)
    + 2 + rows[row].slice(0, column).reduce((length, text) => length + text.length + 3, 0);
  return {
    changes: { from: table.from, to: table.to, insert: lines.join("\n") },
    selection: { anchor: start, head: start + rows[row][column].length },
    scrollIntoView: true,
    userEvent: "input.table",
  };
}
