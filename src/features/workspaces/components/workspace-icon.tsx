export function WorkspaceIcon({ slug, name, iconId, className = "size-9" }: {
  slug: string;
  name: string;
  iconId: string | null;
  className?: string;
}) {
  // 画像はメンバーだけに見せるため、Cookie を送れる通常の img で読み込む（next/image の最適化は Cookie を送らない）。
  return iconId
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={`/api/workspaces/${slug}/images/${iconId}`} alt="" className={`${className} shrink-0 rounded-lg object-cover`} />
    : <span aria-hidden="true" className={`${className} grid shrink-0 place-items-center rounded-lg bg-violet-100 font-semibold text-violet-800`}>
      {[...name][0]}
    </span>;
}
