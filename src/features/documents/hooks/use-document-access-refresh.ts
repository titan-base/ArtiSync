import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { documentForbidden } from "../api/documents-api";

// 画面を開いている間にロールが変わり、操作が断られたら、ページを読み直して今のロールに合わせる。
// 編集中の内容は state に残り、閲覧のみになった場合は useDocumentDrafts が復旧用へ移す。
export function useDocumentAccessRefresh() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener(documentForbidden, refresh);
    return () => window.removeEventListener(documentForbidden, refresh);
  }, [router]);
}
