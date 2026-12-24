import { useSyncExternalStore } from "react";

const key = "artisync:ideas:details";
let fallback: boolean | undefined;

function isOpen() {
  if (fallback !== undefined) return fallback;
  try {
    return localStorage.getItem(key) !== "collapsed";
  } catch {
    return true;
  }
}

function subscribe(refresh: () => void) {
  window.addEventListener(key, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(key, refresh);
    window.removeEventListener("storage", refresh);
  };
}

export function setDetailsOpen(open: boolean) {
  try {
    localStorage.setItem(key, open ? "open" : "collapsed");
    fallback = undefined;
  } catch {
    // ストレージが利用できない場合も、このタブでは開閉できるようにする。
    fallback = open;
  }
  window.dispatchEvent(new Event(key));
}

export function useDetailsOpen() {
  return useSyncExternalStore(subscribe, isOpen, () => true);
}
