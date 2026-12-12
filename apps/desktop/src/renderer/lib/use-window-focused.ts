import { useSyncExternalStore } from "react";

function readWindowFocused(): boolean {
  return document.hasFocus();
}

function watchWindowFocus(listener: () => void): () => void {
  window.addEventListener("focus", listener);
  window.addEventListener("blur", listener);
  return () => {
    window.removeEventListener("focus", listener);
    window.removeEventListener("blur", listener);
  };
}

/** Whether this window has the focus, so the person is looking at it. */
export function useWindowFocused(): boolean {
  return useSyncExternalStore(watchWindowFocus, readWindowFocused, () => true);
}
