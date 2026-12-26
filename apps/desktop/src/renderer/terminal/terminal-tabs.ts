import type { IdTerminal } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";
import type {
  KindTab,
  WorkbenchTab,
  WorkbenchTabId,
  WorkbenchViewKey,
} from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import "./terminal-kind.ts";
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

export function holdTerminalHost(view: WorkbenchViewKey, host: TerminalHost): () => void {
  hosts.set(view, host);

  return () => {
    if (hosts.get(view) === host) hosts.delete(view);
  };
}

export function launchTerminal(view: WorkbenchViewKey): WorkbenchTabId {
  const id = crypto.randomUUID();
  const terminal: IdTerminal = `term_${crypto.randomUUID()}`;
  const tab: WorkbenchTab = { id, kind: "terminal", terminal, owner: "user" };
  const add = (): void => {
    workbench.dispatch(view, { kind: "add", tab, activate: true });
    void workbench.flushed().then(() => forgetHeldShells(view));
  };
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

function forgetHeldShells(view: WorkbenchViewKey): void {
  if (!workbench.serverHolds(view)) return;
  const held = new Set(workbench.getView(view).tabs.map((tab) => tab.id));

  const noted = savedShells.get()[view] ?? [];

  if (!noted.some((shell) => held.has(shell.tab))) return;
  saveShells(view, (shells) => shells.filter((shell) => !held.has(shell.tab)));
}

export function restoreTerminalTabs(view: WorkbenchViewKey): void {
  forgetHeldShells(view);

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

export function followTerminalTab(
  view: WorkbenchViewKey,
  host: TerminalHost,
  { id, terminal, owner }: Pick<KindTab<"terminal">, "id" | "terminal" | "owner">,
): void {
  if (getTerminal(id) !== undefined) return;

  if (owner === "job") terminalActions.openJob({ id, host, terminal });
  else void terminalActions.open({ id, host, terminal, folder: view });
}

export function openJobTerminal(
  view: WorkbenchViewKey,
  host: TerminalHost,
  job: { readonly terminal: IdTerminal; readonly title: string },
): WorkbenchTabId {
  const open = workbench
    .getView(view)
    .tabs.find(
      (tab) => tab.kind === "terminal" && tab.owner === "job" && tab.terminal === job.terminal,
    );
  const id = open?.id ?? crypto.randomUUID();
  workbench.dispatch(view, {
    kind: "add",
    tab: { id, kind: "terminal", terminal: job.terminal, owner: "job" },
    activate: true,
  });
  workbench.dispatch(view, { kind: "activate", id });
  terminalActions.openJob({ id, host, terminal: job.terminal, title: job.title });

  return id;
}
