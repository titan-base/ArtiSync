import Link from "next/link";

const tabs = [
  { id: "overview", label: "Overview", path: "" },
  { id: "documents", label: "ドキュメント", path: "/documents" },
  { id: "tasks", label: "タスク", path: "/tasks" },
  { id: "ideas", label: "アイデア", path: "/ideas" },
] as const;

export type ProjectTab = (typeof tabs)[number]["id"];

// プロジェクトの中の画面を切り替えるタブ。
export function ProjectTabs({ slug, projectId, current }: { slug: string; projectId: string; current: ProjectTab }) {
  return (
    <nav aria-label="プロジェクトの画面" className="flex flex-wrap gap-1 text-sm">
      {tabs.map(({ id, label, path }) => (
        <Link key={id} href={`/w/${slug}/p/${projectId}${path}`} aria-current={id === current ? "page" : undefined}
          className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100 aria-[current=page]:bg-violet-50 aria-[current=page]:font-semibold aria-[current=page]:text-violet-700">{label}</Link>
      ))}
    </nav>
  );
}
