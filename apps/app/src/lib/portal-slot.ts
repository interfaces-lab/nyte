import { useSyncExternalStore } from "react";
import { listenerSet } from "./listeners.ts";

interface PortalSlot {
  /** A ref callback for the element the slot's contents go into. */
  readonly attach: (element: HTMLElement | null) => void;
  readonly use: () => HTMLElement | null;
}

/** An element one part of the window owns, so a view elsewhere in the tree can portal into it. */
export function portalSlot(): PortalSlot {
  let slot: HTMLElement | null = null;
  const listeners = listenerSet();

  return Object.freeze({
    attach(element: HTMLElement | null) {
      if (slot === element) return;
      slot = element;
      listeners.notify();
    },
    use: () => useSyncExternalStore(listeners.subscribe, () => slot),
  });
}
