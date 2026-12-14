import type { IdTerminal } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";
import { jobTerminalTab } from "../workbench/model.ts";
import type { KindTab, WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import { getTerminal, terminalActions } from "./terminal-store.ts";
import type { TerminalHost } from "./terminal-host.ts";

const SavedShells = Type.Record(
  Type.String(),
  Type.Array(Type.Object({ tab: Type.String(), terminal: Type.String() })),
);

const NO_SHELLS: Static<typeof SavedShells> = {};

const savedShells = persisted("nyte.terminal.shells", SavedShells, NO_SHELLS);

const restored = new Set<WorkbenchViewKey>();

const hosts = new Map<WorkbenchViewKey, TerminalHost>();

function saveShells(
  view: WorkbenchViewKey,
  change: (
    shells: readonly { readonly tab: string; readonly terminal: string }[],
  ) => readonly { readonly tab: string; readonly terminal: string }[],
): void {
  const all = savedShells.get();
  const next = change(all[view] ?? []);
  const { [view]: _dropped, ...others } = all;

  savedShells.set(next.length === 0 ? others : { ...others, [view]: [...next] });
}

/** Gives the folder's workbench the server its new shells start on, while its panel is mounted. */
export function holdTerminalHost(view: WorkbenchViewKey, host: TerminalHost): () => void {
  hosts.set(view, host);

  return () => {
    if (hosts.get(view) === host) hosts.delete(view);
  };
}

/**
 * Opens a new shell in the folder's workbench, the old `launch(view, "terminal")`: a tab of its
 * own. With the folder's server known, the shell starts first and its tab joins the desk once the
 * server has the terminal, so no device shows a tab for a terminal that never started; otherwise
 * the shell starts when the tab's panel first shows. Until a desk holds the folder's tabs, the
 * shell is kept with the folder across reloads so it is followed again and not left running unseen.
 */
export function launchTerminal(view: WorkbenchViewKey): WorkbenchTabId {
  const id = crypto.randomUUID();
  const terminal: IdTerminal = `term_${crypto.randomUUID()}`;
  const tab: KindTab<"terminal"> = { id, kind: "terminal", terminal, owner: "user" };
  const add = (): void => workbench.dispatch(view, { kind: "add", tab, activate: true });
  const host = hosts.get(view);

  if (!workbench.serverHolds(view)) {
    saveShells(view, (shells) => [...shells, { tab: id, terminal }]);
  }

  if (host === undefined) {
    add();

    return id;
  }

  void terminalActions.open({ id, host, terminal, folder: view }).then(() => {
    const started = getTerminal(id);

    if (started?.kind === "shell" && started.state.kind !== "failed") {
      add();

      return;
    }

    forgetTerminalTab(view, id);
    void terminalActions.close(id);
  });

  return id;
}

export function forgetTerminalTab(view: WorkbenchViewKey, id: WorkbenchTabId): void {
  saveShells(view, (shells) => shells.filter((shell) => shell.tab !== id));
}

/**
 * Puts back the shells the folder's workbench had before a reload, behind its other tabs, unless
 * a desk already holds the folder's tabs. Restored before the desk loads, they move onto it with
 * the rest of the folder's tabs.
 */
export function restoreTerminalTabs(view: WorkbenchViewKey): void {
  if (restored.has(view) || workbench.serverHolds(view)) return;
  restored.add(view);
  const open = new Set(workbench.getView(view).tabs.map((tab) => tab.id));

  for (const shell of savedShells.get()[view] ?? []) {
    if (open.has(shell.tab)) continue;
    workbench.dispatch(view, {
      kind: "add",
      tab: { id: shell.tab, kind: "terminal", terminal: shell.terminal, owner: "user" },
      activate: false,
    });
  }
}

/**
 * Shows a background job's terminal in the folder's workbench, read-only, the old
 * `openJobTerminal`: the tab it already has, or a new one.
 */
export function openJobTerminal(
  view: WorkbenchViewKey,
  host: TerminalHost,
  job: { readonly terminal: IdTerminal; readonly title: string },
): WorkbenchTabId {
  const id = jobTerminalTab(workbench.getView(view).tabs, job.terminal)?.id ?? crypto.randomUUID();
  workbench.dispatch(view, {
    kind: "add",
    tab: { id, kind: "terminal", terminal: job.terminal, owner: "job" },
    activate: true,
  });
  workbench.dispatch(view, { kind: "activate", id });
  terminalActions.openJob({ id, host, terminal: job.terminal, title: job.title });

  return id;
}
