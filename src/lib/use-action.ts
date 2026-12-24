import { useState } from "react";

// 操作の実行中とエラーの表示をまとめる。成功したら true を返す。
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<unknown>) {
    if (pending) return false;
    setPending(true);
    setError("");
    try {
      await action();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作を完了できませんでした。");
      return false;
    } finally {
      setPending(false);
    }
  }

  return { pending, error, run };
}
