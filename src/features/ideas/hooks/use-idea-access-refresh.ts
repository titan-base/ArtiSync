import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ideaAccessChanged } from "../board-session";

// 画面を開いている間にロールが変わったり除外されたりしたら、ページを読み直して最新の権限に合わせる。
export function useIdeaAccessRefresh() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener(ideaAccessChanged, refresh);
    return () => window.removeEventListener(ideaAccessChanged, refresh);
  }, [router]);
}
