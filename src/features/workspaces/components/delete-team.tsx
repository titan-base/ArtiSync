"use client";

import { useRouter } from "next/navigation";
import { ConfirmDelete } from "@/components/ui/confirm-delete";
import { panel } from "@/components/ui/styles";
import { requestApi, workspaceApiPath } from "@/lib/api";

export function DeleteTeam({ slug, name }: { slug: string; name: string }) {
  const router = useRouter();
  return (
    <section aria-labelledby="delete-team" className={panel}>
      <h3 id="delete-team" className="mb-3 font-semibold">チームの削除</h3>
      <ConfirmDelete label="チームを削除" name={name} description="チームと、その中のプロジェクト・文書がすべて消えます。元に戻せません。"
        onDelete={async (confirmation) => {
          await requestApi(workspaceApiPath(slug), { method: "DELETE", json: { confirmation } });
          router.replace("/");
          router.refresh();
        }} />
    </section>
  );
}
