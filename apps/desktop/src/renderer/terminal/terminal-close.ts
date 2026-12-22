import { errorMessage } from "../../shared/error-message.ts";
import { listenerSet } from "../lib/listener-set.ts";
import type { WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import { getTerminal, terminalActions } from "./terminal-store.ts";
import { forgetTerminalTab } from "./terminal-tabs.ts";

interface Closing {
  readonly view: WorkbenchViewKey;
  readonly id: WorkbenchTabId;
}

type TerminalClose =
  | { readonly kind: "closed" }
  | ({ readonly kind: "confirming"; readonly error: string | undefined } & Closing)
  | ({ readonly kind: "closing" } & Closing);

let terminalClose: TerminalClose = { kind: "closed" };

const listeners = listenerSet();

function set(next: TerminalClose): void {
  terminalClose = next;
  listeners.notify();
}

export const pendingTerminalClose = {
  read: (): TerminalClose => terminalClose,
  subscribe: listeners.subscribe,
};

/** Closes a terminal's tab, or asks first while its shell runs something. Resolves to whether it closed. */
export async function closeTerminal(view: WorkbenchViewKey, id: WorkbenchTabId): Promise<boolean> {
  const terminal = getTerminal(id);

  try {
    const busy =
      terminal?.kind === "shell" &&
      terminal.state.kind === "running" &&
      !(await terminalActions.idle(id));

    if (!busy) {
      await endTerminal(view, id);

      return true;
    }
    set({ kind: "confirming", view, id, error: undefined });
  } catch (cause) {
    set({ kind: "confirming", view, id, error: errorMessage(cause) });
  }

  return false;
}

export async function confirmTerminalClose(): Promise<boolean> {
  const pending = terminalClose;

  if (pending.kind !== "confirming") return false;
  const { view, id } = pending;

  set({ kind: "closing", view, id });

  try {
    await endTerminal(view, id);
    set({ kind: "closed" });

    return true;
  } catch (cause) {
    set({ kind: "confirming", view, id, error: errorMessage(cause) });

    return false;
  }
}

export function dismissTerminalClose(): void {
  set({ kind: "closed" });
}

async function endTerminal(view: WorkbenchViewKey, id: WorkbenchTabId): Promise<void> {
  const tab = workbench.getView(view).tabs.find((candidate) => candidate.id === id);

  workbench.dispatch(view, { kind: "close", id });

  try {
    await terminalActions.close(id);
  } catch (cause: unknown) {
    if (tab !== undefined) workbench.dispatch(view, { kind: "add", tab, activate: true });
    throw cause;
  }

  forgetTerminalTab(view, id);
}
