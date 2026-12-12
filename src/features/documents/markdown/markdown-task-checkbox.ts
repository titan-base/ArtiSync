import { EditorView, WidgetType } from "@codemirror/view";

export function taskCheckboxChange(source: string, from: number, checked: boolean) {
  if (!/^\[[^\]\r\n]\]$/u.test(source)) return;
  return { from: from + 1, to: from + source.length - 1, insert: checked ? "x" : " " };
}

export class TaskCheckbox extends WidgetType {
  constructor(readonly from: number, readonly marker: string, readonly label: string) { super(); }

  eq(other: TaskCheckbox) {
    return this.from === other.from && this.marker === other.marker && this.label === other.label;
  }

  toDOM(view: EditorView) {
    const input = view.dom.ownerDocument.createElement("input");
    input.type = "checkbox";
    input.className = "md-task-checkbox";
    this.updateDOM(input, view);
    return input;
  }

  updateDOM(dom: HTMLElement, view: EditorView) {
    if (dom.tagName !== "INPUT") return false;
    const input = dom as HTMLInputElement;
    input.checked = this.marker !== "[ ]";
    input.setAttribute("aria-label", this.label || "タスク");
    input.onmousedown = (event) => {
      if (view.hasFocus) event.preventDefault();
    };
    input.onchange = () => {
      const current = view.state.sliceDoc(this.from, this.from + this.marker.length);
      const change = current === this.marker && taskCheckboxChange(current, this.from, input.checked);
      if (change) view.dispatch({ changes: change, userEvent: "input.task" });
    };
    return true;
  }
}
