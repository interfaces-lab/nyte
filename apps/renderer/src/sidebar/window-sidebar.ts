import { useSyncExternalStore } from "react";
import { elementVariable } from "../lib/element-variable.ts";
import type { ElementVariable } from "../lib/element-variable.ts";

export const SIDEBAR_WIDTH = { min: 214, max: 400, step: 8, default: 256 } as const;

const STORAGE_KEY = "nyte.desktop.sidebar.v3";

interface StoredSidebarState {
  readonly visible: boolean;
  readonly width: number;
}

const DEFAULT_STATE: StoredSidebarState = {
  visible: true,
  width: SIDEBAR_WIDTH.default,
};

const listeners = new Set<() => void>();
let currentState: StoredSidebarState | undefined;
let widthVar: ElementVariable | undefined;

function pixels(value: number): string {
  return `${String(value)}px`;
}

export function clampSidebarWidth(value: number): number {
  return Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, Math.round(value)));
}

function readStoredState(): StoredSidebarState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_STATE;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_STATE;
    const visible =
      "visible" in parsed && typeof parsed.visible === "boolean"
        ? parsed.visible
        : DEFAULT_STATE.visible;
    const width =
      "width" in parsed && typeof parsed.width === "number" && Number.isFinite(parsed.width)
        ? clampSidebarWidth(parsed.width)
        : DEFAULT_STATE.width;

    return { visible, width };
  } catch {
    return DEFAULT_STATE;
  }
}

function writeStoredState(next: StoredSidebarState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    void 0;
  }
}

function readState(): StoredSidebarState {
  currentState ??= readStoredState();

  return currentState;
}

function setState(next: StoredSidebarState): void {
  const prev = readState();
  if (prev.visible === next.visible && prev.width === next.width) return;
  currentState = next;
  writeStoredState(next);
  if (prev.width !== next.width) {
    widthVar?.set(pixels(next.width));
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function widthVariable(): ElementVariable {
  if (widthVar !== undefined) return widthVar;
  const created = elementVariable("--nyte-sidebar-width", pixels(readState().width));
  widthVar = created;

  return created;
}

export function useSidebarOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readState().visible,
    () => DEFAULT_STATE.visible,
  );
}

export function useSidebarWidth(): number {
  return useSyncExternalStore(
    subscribe,
    () => readState().width,
    () => DEFAULT_STATE.width,
  );
}

export function attachSidebarWidth(element: HTMLElement | null): (() => void) | undefined {
  return widthVariable().attach(element);
}

/** Previews a width while the person drags, without storing it. */
export function applySidebarWidth(value: number): void {
  widthVariable().set(pixels(value));
}

export const windowSidebar = Object.freeze({
  toggle(): void {
    const state = readState();
    setState({ ...state, visible: !state.visible });
  },
  setOpen(open: boolean): void {
    const state = readState();
    setState({ ...state, visible: open });
  },
  setWidth(value: number): void {
    const state = readState();
    setState({ ...state, width: clampSidebarWidth(value) });
  },
});
