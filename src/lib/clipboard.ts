// クリップボードへコピーし、できたかどうかを返す。
// HTTPS でないページなどでは navigator.clipboard 自体がなく、呼び出すと例外になる。
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
