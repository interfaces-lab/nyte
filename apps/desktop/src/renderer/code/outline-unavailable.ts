import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";

const reasons = new Map<string, string>();

export const NO_OUTLINE = "No outline for this kind of file.";

/** What stands in place of an outline that can't be shown. */
export function outlineNote(reason: string): string {
  return reason === NO_OUTLINE ? reason : `Unavailable: ${reason}`;
}

const listeners = listenerSet();

/** Why a file has no outline, as its language server said when the file's symbols were last read. */
export const outlineUnavailable = {
  set(path: string, reason: string | undefined): void {
    if (reasons.get(path) === reason) return;
    if (reason === undefined) reasons.delete(path);
    else reasons.set(path, reason);
    listeners.notify();
  },
};

export function useOutlineUnavailable(path: string | undefined): string | undefined {
  return useSyncExternalStore(listeners.subscribe, () =>
    path === undefined ? undefined : reasons.get(path),
  );
}
