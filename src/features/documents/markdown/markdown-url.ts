const internalWikiUrl = /^artisync-(?:wiki|embed):(?:[A-Za-z0-9_.!~*'()-]|%[0-9a-fA-F]{2})+$/;

export function sanitizeMarkdownUrl(url: string) {
  // Check characters before the browser normalizes the URL.
  for (let index = 0; index < url.length; index++) {
    const code = url.charCodeAt(index);
    if (code < 32 || code === 127) return "";
  }
  if (internalWikiUrl.test(url)) {
    try {
      decodeURIComponent(url.slice(url.indexOf(":") + 1));
      return url;
    } catch {
      return "";
    }
  }
  if (/\s|\\/.test(url)) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//") || /^[^/?#]*:/.test(url)) return "";
  return url;
}
