import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getIdeaUser, ideaService } from "@/server/bootstrap";
import { ProjectList } from "@/features/ideas/components/project-list";

export default function Page() {
  return <Suspense fallback="読み込み中…"><Projects /></Suspense>;
}

async function Projects() {
  const user = await getIdeaUser(await headers());
  if (!user) redirect("/login");
  return <ProjectList projects={await ideaService.list(user.id)} />;
}
