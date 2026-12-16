import { ChangeSet, type Text } from "@codemirror/state";

export function markdownTextChange(before: string, after: string) {
  let from = 0;
  const sharedLength = Math.min(before.length, after.length);
  while (from < sharedLength && before[from] === after[from]) from++;
  if (from === before.length && from === after.length) return;

  let to = before.length;
  let end = after.length;
  while (to > from && end > from && before[to - 1] === after[end - 1]) {
    to--;
    end--;
  }
  return { from, to, insert: after.slice(from, end) };
}

export function rebaseMarkdownTextChange(base: Text, body: string, local: ChangeSet) {
  const change = markdownTextChange(base.toString(), body);
  return change ? ChangeSet.of(change, base.length).map(local) : undefined;
}
