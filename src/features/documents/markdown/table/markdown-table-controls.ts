import type { TableAction } from "./markdown-table";

export type TableAxis = "row" | "column";
export type TableBand = { axis: TableAxis; index: number };

export function selectTableBand(wrapper: HTMLElement, band?: TableBand) {
  wrapper.querySelectorAll("[data-band-selected]").forEach((cell) => cell.removeAttribute("data-band-selected"));
  if (band) wrapper.querySelectorAll(`[data-${band.axis}-index="${band.index}"]`).forEach((cell) => {
    cell.setAttribute("data-band-selected", band.axis);
  });
}

export function tableBandControls(wrapper: HTMLElement,
  change: (band: TableBand, destination: number, move: boolean) => void) {
  const document = wrapper.ownerDocument;
  let dragged: TableBand | undefined;
  return {
    append(cell: HTMLTableCellElement, row: number, column: number) {
      cell.dataset.rowIndex = String(row);
      cell.dataset.columnIndex = String(column);
      const bands: TableBand[] = [];
      if (row === 0) bands.push({ axis: "column", index: column });
      if (column === 0 && row > 0) bands.push({ axis: "row", index: row });
      for (const band of bands) {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.draggable = true;
        handle.className = `md-table-handle md-table-handle-${band.axis}`;
        handle.textContent = "⠿";
        handle.setAttribute("aria-label", `${band.index + 1}${band.axis === "row" ? "行目" : "列目"}を選択`);
        handle.onclick = () => selectTableBand(wrapper, band);
        handle.ondragstart = (event) => {
          dragged = band;
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", handle.getAttribute("aria-label") ?? "");
          }
          selectTableBand(wrapper, band);
        };
        handle.ondragend = () => { dragged = undefined; };
        const insert = tableAddButton(document, band.axis, () => change(band, band.index, false));
        insert.className = `md-table-insert md-table-insert-${band.axis}`;
        insert.title = band.axis === "row" ? "上に行を追加" : "左に列を追加";
        insert.setAttribute("aria-label", `${band.index + 1}${band.axis === "row" ? "行目" : "列目"}の${insert.title}`);
        cell.append(handle, insert);
      }
      const destination = () => dragged?.axis === "row" ? row : column;
      cell.ondragover = (event) => {
        if (!dragged || (dragged.axis === "row" && row === 0)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      };
      cell.ondrop = (event) => {
        if (!dragged || (dragged.axis === "row" && row === 0)) return;
        event.preventDefault();
        const target = destination();
        if (target !== dragged.index) change(dragged, target, true);
        dragged = undefined;
      };
    },
  };
}

export function tableAddButton(document: Document, axis: "row" | "column", onAdd: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `md-table-add md-table-add-${axis}`;
  button.textContent = "＋";
  button.title = axis === "row" ? "行を下に追加" : "列を右に追加";
  button.setAttribute("aria-label", button.title);
  button.onclick = onAdd;
  return button;
}

const insertions = [
  ["add-row-above", "上に行を追加"],
  ["add-row", "下に行を追加"],
  ["add-column-left", "左に列を追加"],
  ["add-column", "右に列を追加"],
] as const satisfies readonly (readonly [TableAction, string])[];

export function openTableInsertMenu(wrapper: HTMLElement, event: MouseEvent, insert: (action: typeof insertions[number][0]) => void) {
  event.preventDefault();
  wrapper.querySelector(".md-table-insert-menu")?.remove();
  const document = wrapper.ownerDocument;
  const menu = document.createElement("div");
  menu.className = "md-table-insert-menu";
  menu.popover = "auto";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "表に行や列を追加");
  for (const [action, label] of insertions) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = () => {
      menu.hidePopover();
      insert(action);
    };
    menu.append(button);
  }
  menu.addEventListener("toggle", () => {
    if (!menu.matches(":popover-open")) menu.remove();
  });
  wrapper.append(menu);
  menu.showPopover();
  const margin = 8;
  menu.style.left = `${Math.max(margin, Math.min(event.clientX, document.documentElement.clientWidth - menu.offsetWidth - margin))}px`;
  menu.style.top = `${Math.max(margin, Math.min(event.clientY, document.documentElement.clientHeight - menu.offsetHeight - margin))}px`;
  menu.querySelector("button")?.focus({ preventScroll: true });
}
