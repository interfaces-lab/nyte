import { Fragment, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { listenerSet } from "../lib/listener-set.ts";

type HostDialog = (close: () => void) => ReactElement;

interface Shown {
  readonly key: number;
  readonly dialog: HostDialog;
}

const listeners = listenerSet();
let shown: Shown | undefined;
let last = 0;

/** Shows a dialog from a menu item, which is gone by the time the dialog opens. */
export function showHostDialog(dialog: HostDialog): void {
  last += 1;
  shown = { key: last, dialog };
  listeners.notify();
}

function dismiss(dialog: Shown): void {
  if (shown !== dialog) return;
  shown = undefined;
  listeners.notify();
}

export function HostDialogs(): ReactElement | null {
  const current = useSyncExternalStore(listeners.subscribe, () => shown);

  if (current === undefined) return null;

  return <Fragment key={current.key}>{current.dialog(() => dismiss(current))}</Fragment>;
}
