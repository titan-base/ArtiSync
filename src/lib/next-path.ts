const origin = "https://artisync.invalid";

// 認証後の戻り先。外部のサイトへ移されないよう、このサイト内のパスだけを受け付ける。
export function safeNextPath(value: string | string[] | undefined) {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  try {
    // URL の解釈に任せて、"//" や "/\" のように別のホストになるものを弾く。
    const url = new URL(value, origin);
    const path = url.pathname + url.search;
    return url.origin === origin && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
}

export function withNextPath(path: string, next: string) {
  return next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
}
