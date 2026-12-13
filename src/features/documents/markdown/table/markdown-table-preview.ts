import { syntaxTree } from "@codemirror/language";
import { Facet, StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { createElement, memo } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { markdownFrontMatter, markdownReferences } from "../obsidian-markdown";
import { sanitizeMarkdownUrl } from "../markdown-url";
import { MarkdownTableCellPreview } from "../../components/markdown-table-cell-preview";
import { editMarkdownTableAt, markdownTableCellChange, readMarkdownTable, type MarkdownTable, type TableAction } from "./markdown-table";
import { openTableInsertMenu, selectTableBand, tableAddButton, tableBandControls, type TableBand } from "./markdown-table-controls";

type OpenWiki = (target: string, view: EditorView) => boolean;

export function handleTableCellClick(
  event: Pick<MouseEvent, "ctrlKey" | "metaKey">,
  link: DOMStringMap | undefined,
  actions: {
    finish: () => void;
    openWiki?: (target: string) => void;
    openExternal: (url: string, target: string, features: string) => void;
    edit: () => void;
  },
) {
  actions.finish();
  if ((event.ctrlKey || event.metaKey) && link) {
    if (link.wikiTarget && actions.openWiki) return actions.openWiki(link.wikiTarget);
    const safe = sanitizeMarkdownUrl(link.externalHref ?? "");
    if (/^https?:\/\//i.test(safe)) return actions.openExternal(safe, "_blank", "noopener,noreferrer");
  }
  actions.edit();
}

const wikiHandlers = Facet.define<OpenWiki>();
const editorFocus = StateEffect.define<boolean>();
const activeCells = new WeakMap<HTMLElement, { from: number; to: number; value: string; row: number; column: number; finish: () => void }>();
const destroyedTables = new WeakSet<HTMLElement>();
const latestTables = new WeakMap<HTMLElement, TablePreview>();
const cellRoots = new WeakMap<HTMLElement, Root>();
const CellPreview = memo(MarkdownTableCellPreview);

function editableText(source: string) {
  return source.replace(/(`+)[^`]*?\1(?!`)|\\.|<br\s*\/?>/gi,
    (match) => match.startsWith("<") ? "\n" : match);
}

function tableElementAt(view: EditorView, start: number) {
  return [...view.contentDOM.querySelectorAll<HTMLElement>("[data-table-start]")]
    .find((element) => view.posAtDOM(element) === start);
}

function openCell(view: EditorView, start: number, row: number, column: number) {
  tableElementAt(view, start)?.querySelector<HTMLButtonElement>(`[data-cell="${row}:${column}"]`)?.click();
}

function currentTable(view: EditorView, wrapper: HTMLElement) {
  if (destroyedTables.has(wrapper) || !wrapper.isConnected || !view.contentDOM.contains(wrapper)) return;
  const from = view.posAtDOM(wrapper);
  const latest = latestTables.get(wrapper);
  if (latest?.table.from === from && view.state.sliceDoc(from, latest.table.to) === latest.source) return latest.table;
  const node = syntaxTree(view.state).topNode.childAfter(from);
  if (node?.from !== from) return;
  const table = readMarkdownTable(view.state, node);
  if (table) wrapper.dataset.tableStart = String(from);
  return table;
}

class TablePreview extends WidgetType {
  constructor(readonly table: MarkdownTable, readonly source: string,
    readonly references: ReadonlyMap<string, string>, readonly referenceKey: string) { super(); }

  eq(other: TablePreview) {
    return this.source === other.source && this.referenceKey === other.referenceKey;
  }

  updateDOM(wrapper: HTMLElement, _view: EditorView, previous: this) {
    if (this.referenceKey !== previous.referenceKey) return false;
    const active = activeCells.get(wrapper);
    if (!this.eq(previous) && (!active || previous.table.from !== this.table.from ||
      previous.table.alignment.join("|") !== this.table.alignment.join("|") ||
      previous.table.rows.length !== this.table.rows.length ||
      this.table.rows.some((cells, row) => cells.length !== previous.table.rows[row].length ||
        cells.some((cell, column) => (row !== active.row || column !== active.column) &&
          cell.text !== previous.table.rows[row][column].text)))) return false;
    latestTables.set(wrapper, this);
    wrapper.dataset.tableStart = String(this.table.from);
    return true;
  }

  toDOM(view: EditorView) {
    const document = view.dom.ownerDocument;
    const wrapper = document.createElement("div");
    wrapper.className = "md-table-preview";
    wrapper.dataset.tableStart = String(this.table.from);
    latestTables.set(wrapper, this);
    const table = document.createElement("table");
    table.setAttribute("aria-label", "Markdown 表");
    const header = table.createTHead();
    const body = table.createTBody();
    const width = this.table.alignment.length;
    const previewHost = document.createElement("div");
    previewHost.hidden = true;
    const root = createRoot(previewHost);
    cellRoots.set(wrapper, root);
    const slots: { row: number; column: number; element: HTMLElement }[] = [];
    const renderCells = (current: MarkdownTable) => root.render(slots.map(({ row, column, element }) =>
      createPortal(createElement(CellPreview, { text: current.rows[row]?.[column]?.text ?? "", references: this.references }), element, `${row}:${column}`),
    ));
    const applyBandChange = (row: number, column: number, action: TableAction, band: TableBand, dropIndex?: number) => {
      activeCells.get(wrapper)?.finish();
      const current = currentTable(view, wrapper);
      if (!current) return;
      const scrollLeft = wrapper.scrollLeft;
      const transaction = editMarkdownTableAt(current, row, column, action, dropIndex);
      if (!transaction) return;
      if (view.hasFocus) view.contentDOM.blur();
      view.dispatch({ ...transaction, effects: editorFocus.of(false), scrollIntoView: false });
      const updated = tableElementAt(view, current.from);
      if (!updated) return;
      updated.scrollLeft = scrollLeft;
      selectTableBand(updated, band);
      updated.querySelector<HTMLButtonElement>(
        `[data-${band.axis}-index="${band.index}"] > .md-table-handle-${band.axis}`,
      )?.focus({ preventScroll: true });
    };
    const controls = tableBandControls(wrapper, (band, destination, move) => {
      const row = band.axis === "row" ? band.index : 0;
      const column = band.axis === "column" ? band.index : 0;
      const action = band.axis === "row" ? (move ? "move-row-up" : "add-row-above")
        : (move ? "move-column-left" : "add-column-left");
      applyBandChange(row, column, action, { axis: band.axis, index: destination }, move ? destination : undefined);
    });

    this.table.rows.forEach((cells, rowIndex) => {
      const row = rowIndex === 0 ? header.insertRow() : body.insertRow();
      for (let column = 0; column < width; column++) {
        const cell = cells[column];
        const element = document.createElement(rowIndex === 0 ? "th" : "td");
        element.oncontextmenu = (event) => openTableInsertMenu(wrapper, event, (action) => {
          const band: TableBand = action === "add-row-above" ? { axis: "row", index: Math.max(1, rowIndex) }
            : action === "add-row" ? { axis: "row", index: rowIndex + 1 }
              : { axis: "column", index: column + Number(action === "add-column") };
          applyBandChange(rowIndex, column, action, band);
        });
        if (rowIndex === 0) element.scope = "col";
        const alignment = this.table.alignment[column];
        if (alignment.endsWith(":")) element.style.textAlign = alignment.startsWith(":") ? "center" : "right";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "md-table-cell-button";
        button.dataset.cell = `${rowIndex}:${column}`;
        const content = document.createElement("span");
        slots.push({ row: rowIndex, column, element: content });
        button.append(content);
        button.setAttribute("aria-label", `${rowIndex + 1}行 ${column + 1}列を編集${cell?.text ? `、${cell.text}` : ""}`);
        button.onmousedown = (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
        };
        const edit = (event: MouseEvent) => {
          selectTableBand(wrapper);
          const current = currentTable(view, wrapper);
          if (!current) return;
          const rowCells = current.rows[rowIndex];
          const target = rowCells?.[column];
          if (target) {
            const hit = event.detail ? document.caretPositionFromPoint?.(event.clientX, event.clientY) : undefined;
            const text = hit?.offsetNode.textContent ?? "";
            const index = text && hit && button.contains(hit.offsetNode) ? target.text.indexOf(text) : -1;
            const offset = index >= 0 && hit ? index + hit.offset : target.text.length;
            this.editCell(view, wrapper, button, renderCells, target, rowIndex, column, offset);
            return;
          }
          this.changeStructure(view, wrapper, rowIndex, 0, "pad-row", { row: rowIndex, column });
        };
        button.onclick = (event) => {
          const link = event.target instanceof Element
            ? event.target.closest<HTMLElement>("[data-wiki-target], [data-external-href]")?.dataset
            : undefined;
          const openWiki = view.state.facet(wikiHandlers)[0];
          handleTableCellClick(event, link, {
            finish: () => activeCells.get(wrapper)?.finish(),
            openWiki: openWiki && ((target) => openWiki(target, view)),
            openExternal: window.open.bind(window),
            edit: () => edit(event),
          });
        };
        element.append(button);
        controls.append(element, rowIndex, column);
        row.append(element);
      }
    });

    const frame = document.createElement("div");
    frame.className = "md-table-frame";
    const addRow = tableAddButton(document, "row", () => {
      const current = currentTable(view, wrapper);
      if (!current) return;
      const row = current.rows.length - 1;
      applyBandChange(row, 0, "add-row", { axis: "row", index: row + 1 });
    });
    const addColumn = tableAddButton(document, "column", () => {
      const current = currentTable(view, wrapper);
      if (!current) return;
      const column = current.alignment.length;
      applyBandChange(0, column - 1, "add-column", { axis: "column", index: column });
    });
    frame.append(table, addColumn, addRow);
    wrapper.append(frame, previewHost);
    renderCells(this.table);
    return wrapper;
  }

  destroy(wrapper: HTMLElement) {
    destroyedTables.add(wrapper);
    activeCells.delete(wrapper);
    const root = cellRoots.get(wrapper);
    cellRoots.delete(wrapper);
    if (root) queueMicrotask(() => root.unmount());
  }

  private changeStructure(view: EditorView, wrapper: HTMLElement, row: number, column: number, action: TableAction,
    focus: { row: number; column: number }) {
    activeCells.get(wrapper)?.finish();
    const table = currentTable(view, wrapper);
    if (!table) return;
    const transaction = editMarkdownTableAt(table, row, column, action);
    if (!transaction) return;
    if (view.hasFocus) view.contentDOM.blur();
    view.dispatch({ ...transaction, effects: editorFocus.of(false) });
    requestAnimationFrame(() => {
      if (view.dom.isConnected) openCell(view, table.from, focus.row, focus.column);
    });
  }

  private editCell(view: EditorView, wrapper: HTMLElement, button: HTMLButtonElement, renderCells: (table: MarkdownTable) => void,
    cell: MarkdownTable["rows"][number][number], row: number, column: number, caret: number) {
    const input = wrapper.ownerDocument.createElement("textarea");
    input.className = "md-table-cell-input";
    input.rows = 1;
    const initialValue = editableText(cell.text);
    input.value = initialValue;
    input.setAttribute("aria-label", `${row + 1}行 ${column + 1}列の内容`);
    const tableStart = view.posAtDOM(wrapper);
    const active = { from: cell.from - tableStart, to: cell.to - tableStart, value: cell.text, row, column, finish };
    activeCells.set(wrapper, active);
    button.replaceWith(input);
    input.focus();
    const offset = caret === cell.text.length ? initialValue.length : editableText(cell.text.slice(0, caret)).length;
    input.setSelectionRange(offset, offset);
    if (!view.hasFocus) {
      view.dispatch({ selection: { anchor: cell.from }, effects: editorFocus.of(false) });
    }

    function commit() {
      const insert = input.value === initialValue ? cell.text
        : input.value.replace(/\r?\n/g, "<br>").replace(/\\.|\|/g, (mark) => mark === "|" ? "\\|" : mark);
      if (insert === active.value) return;
      if (destroyedTables.has(wrapper) || !wrapper.isConnected || !view.contentDOM.contains(wrapper)) return;
      const start = view.posAtDOM(wrapper);
      const from = start + active.from;
      const to = start + active.to;
      if (view.state.sliceDoc(from, to) !== active.value) return;
      const change = markdownTableCellChange(view.state, from, to, insert);
      active.value = insert;
      active.from = change.contentFrom - start;
      active.to = active.from + insert.length;
      view.dispatch({ changes: change, userEvent: "input.table" });
    }

    input.oninput = (event) => {
      if (!(event as InputEvent).isComposing) commit();
    };
    input.addEventListener("compositionend", commit);
    function finish() {
      if (activeCells.get(wrapper) !== active || !input.isConnected) return;
      commit();
      if (destroyedTables.has(wrapper)) return;
      activeCells.delete(wrapper);
      const latest = currentTable(view, wrapper);
      if (!latest) return;
      const text = latest.rows[row]?.[column]?.text ?? "";
      renderCells(latest);
      button.setAttribute("aria-label", `${row + 1}行 ${column + 1}列を編集${text ? `、${text}` : ""}`);
      input.replaceWith(button);
    }
    input.onblur = () => {
      if (!destroyedTables.has(wrapper)) queueMicrotask(finish);
    };
    input.onkeydown = (event) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
        button.focus();
        return;
      }
      if (event.key !== "Tab" && (event.key !== "Enter" || event.shiftKey)) return;
      const current = currentTable(view, wrapper);
      if (!current) return;
      const width = current.alignment.length;
      const next = event.key === "Tab" ? row * width + column + (event.shiftKey ? -1 : 1)
        : (row + 1) * width + column;
      if (next < 0) return;
      event.preventDefault();
      finish();
      const nextRow = Math.floor(next / width);
      const nextColumn = next % width;
      if (nextRow < current.rows.length) {
        openCell(view, current.from, nextRow, nextColumn);
      } else {
        this.changeStructure(view, wrapper, row, column, "add-row", { row: nextRow, column: nextColumn });
      }
    };
  }
}

function previews(state: EditorState, focused: boolean) {
  const ranges = [];
  const body = state.doc.toString();
  let references: Map<string, string> | undefined;
  let referenceKey = "";
  const frontMatterEnd = markdownFrontMatter(body)?.[0].length ?? 0;
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "Table" || node.from < frontMatterEnd) continue;
    if (focused && state.selection.ranges.some((range) => range.from <= node.to && range.to >= node.from)) continue;
    const table = readMarkdownTable(state, node);
    if (!table?.alignment.length) continue;
    if (!references) {
      references = markdownReferences(body, syntaxTree(state), frontMatterEnd);
      referenceKey = JSON.stringify([...references]);
    }
    ranges.push(Decoration.replace({
      block: true,
      widget: new TablePreview(table, state.sliceDoc(table.from, table.to), references, referenceKey),
    }).range(table.from, table.to));
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define<{ focused: boolean; decorations: DecorationSet }>({
  create(state) { return { focused: false, decorations: previews(state, false) }; },
  update(previous, transaction) {
    const focus = transaction.effects.find((effect) => effect.is(editorFocus));
    const focused = focus?.value ?? previous.focused;
    if (!focus && !transaction.docChanged && !transaction.selection && syntaxTree(transaction.startState) === syntaxTree(transaction.state)) {
      return previous;
    }
    return { focused, decorations: previews(transaction.state, focused) };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

export function markdownTablePreview(openWiki?: OpenWiki) {
  return [field, tableExtensions, openWiki ? wikiHandlers.of(openWiki) : []] as const;
}

const tableExtensions = [
  EditorView.focusChangeEffect.of((_state, focused) => editorFocus.of(focused)),
  EditorView.theme({
    // CodeMirror measures block widgets by their border box for cursor hit-testing.
    ".md-table-preview": { padding: "1.4rem 0.5rem 0.65rem 1.5rem", overflowX: "auto" },
    ".md-table-frame": {
      display: "inline-grid", gridTemplateColumns: "minmax(0, max-content) 1.25rem",
      gridTemplateAreas: '"table column" "row ."', maxWidth: "100%", minWidth: "min-content",
    },
    ".md-table-preview table": { gridArea: "table", borderCollapse: "collapse", color: "#1e293b" },
    ".md-table-preview th, .md-table-preview td": {
      position: "relative", border: "1px solid #dbe2ea", textAlign: "left", verticalAlign: "top",
    },
    ".md-table-preview th": { background: "#f8fafc", fontWeight: "650" },
    ".md-table-cell-button": {
      display: "block", width: "100%", minWidth: "3.75em", padding: "0.35rem 0.65rem",
      textAlign: "inherit", whiteSpace: "normal", overflowWrap: "anywhere", cursor: "text",
    },
    ".md-table-cell-button:hover, .md-table-cell-button:focus-visible": { background: "#f5f3ff" },
    ".md-table-cell-button [data-wiki-target], .md-table-cell-button [data-external-href]": { cursor: "pointer" },
    ".md-table-cell-input": {
      display: "block", fieldSizing: "content", width: "100%", minWidth: "3.75em", resize: "none",
      padding: "0.35rem 0.65rem", outline: "2px solid #c4b5fd", outlineOffset: "-2px", background: "#faf5ff",
    },
    ".md-table-add": {
      display: "grid", placeItems: "center", minHeight: "1.25rem", lineHeight: "1",
      // Keep the hit area available while hiding the control at rest.
      border: "1px solid #dbe2ea", color: "#64748b", cursor: "pointer", opacity: "0",
    },
    ".md-table-add-row": { gridArea: "row", borderTopWidth: "0" },
    ".md-table-add-column": { gridArea: "column", borderLeftWidth: "0" },
    ".md-table-add:hover, .md-table-add:focus-visible": { opacity: "1", background: "#f5f3ff", color: "#6d28d9" },
    ".md-table-handle, .md-table-insert": {
      position: "absolute", zIndex: "1", opacity: "0", display: "grid", placeItems: "center",
      width: "1rem", height: "1rem", borderRadius: "0.2rem", color: "#64748b", lineHeight: "1",
    },
    ".md-table-handle": { cursor: "grab" },
    ".md-table-insert": { cursor: "pointer" },
    ".md-table-handle-row": { right: "100%", top: "50%", transform: "translateY(-50%)" },
    ".md-table-handle-column": { bottom: "100%", left: "50%", transform: "translateX(-50%)" },
    ".md-table-insert-row": { right: "100%", top: "0", transform: "translateY(-50%)", zIndex: "2" },
    ".md-table-insert-column": { bottom: "100%", left: "0", transform: "translateX(-50%)", zIndex: "2" },
    ".md-table-handle:hover, .md-table-handle:focus-visible, .md-table-insert:hover, .md-table-insert:focus-visible": {
      opacity: "1", background: "#ede9fe", color: "#6d28d9",
    },
    ".md-table-preview [data-band-selected]": { background: "#f5f3ff" },
    ".md-table-preview [data-band-selected=row]": { borderTopColor: "#8b5cf6", borderBottomColor: "#8b5cf6" },
    ".md-table-preview [data-band-selected=column]": { borderLeftColor: "#8b5cf6", borderRightColor: "#8b5cf6" },
    ".md-table-preview [data-band-selected=row]:first-child": { borderLeftColor: "#8b5cf6" },
    ".md-table-preview [data-band-selected=row]:last-child": { borderRightColor: "#8b5cf6" },
    ".md-table-preview thead [data-band-selected=column]": { borderTopColor: "#8b5cf6" },
    ".md-table-preview tbody tr:last-child [data-band-selected=column]": { borderBottomColor: "#8b5cf6" },
    ".md-table-insert-menu": {
      position: "fixed", inset: "auto", margin: "0", padding: "0.25rem", border: "1px solid #dbe2ea",
      borderRadius: "0.5rem", background: "white", color: "#1e293b", boxShadow: "0 6px 20px #0f172a26",
    },
    ".md-table-insert-menu button": {
      display: "block", width: "100%", textAlign: "left", padding: "0.3rem 0.65rem",
      borderRadius: "0.25rem", cursor: "pointer",
    },
    ".md-table-insert-menu button:hover, .md-table-insert-menu button:focus-visible": { background: "#f5f3ff" },
  }),
];
