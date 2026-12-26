import type { Connection } from "@nyte-ai/sdk/connect";
import { create, props } from "@stylexjs/stylex";
import { lazy, Suspense, useState } from "react";
import type { ReactElement } from "react";
import { keptTerminals } from "./kept-terminals.ts";
import type { KeptTerminals } from "./kept-terminals.ts";
import {
  activeTab,
  applyLayoutAction,
  focusedPane,
  frontDocument,
  hideTerminals,
  insertTab,
  listPanes,
  renameTerminal,
  restoreTerminals,
  showTerminals,
  terminalTabs,
} from "./split-layout.ts";
import type { PutAway, SplitLayout, TerminalTab } from "./split-layout.ts";

const TerminalSession = lazy(async () => ({
  default: (await import("./terminal-session.tsx")).TerminalSession,
}));

export function sessionArea(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function windowTerminals(folder: string): KeptTerminals {
  return keptTerminals(sessionArea(), folder);
}

export function withKeptTerminals(
  layout: SplitLayout,
  kept: KeptTerminals,
  newId: () => string,
): SplitLayout {
  const { away, terminals } = kept.read();

  if (away) return layout;
  const shown = showTerminals(
    layout,
    terminals.map((each) => each.tab),
    newId,
  );

  return frontDocument(layout) === undefined
    ? shown
    : applyLayoutAction(shown, { kind: "focus", pane: layout.focus[0] });
}

export function nextTerminalTitle(titles: readonly string[]): string {
  const taken = new Set(titles);
  let number = 1;

  while (taken.has(`Terminal ${String(number)}`)) number += 1;

  return `Terminal ${String(number)}`;
}

export interface Terminals {
  readonly open: boolean;
  readonly host: (id: string) => HTMLElement;
  readonly toggle: () => void;
  readonly create: () => void;
  readonly fresh: () => TerminalTab;
  readonly sessions: ReactElement;
}

export function useTerminals({
  connection,
  folder,
  layout,
  updateLayout,
  relayout,
  newId,
  kept,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly layout: SplitLayout;
  readonly updateLayout: (change: (current: SplitLayout) => SplitLayout) => void;
  /** Changes the layout and gives the focus to the pane in front. */
  readonly relayout: (change: (current: SplitLayout) => SplitLayout) => void;
  readonly newId: () => string;
  readonly kept: KeptTerminals;
}): Terminals {
  const [away, setAwayState] = useState<readonly TerminalTab[]>(() => {
    const before = kept.read();

    return before.away ? before.terminals.map((each) => each.tab) : [];
  });
  const [panes, setPanes] = useState<PutAway | undefined>();
  const [hosts] = useState(() => new Map<string, HTMLElement>());
  const shown = terminalTabs(layout);
  const drawn = new Set(
    listPanes(layout.root).flatMap((pane) => {
      const tab = activeTab(pane);

      return tab?.kind === "terminal" && (layout.zoom === null || layout.zoom === pane.id)
        ? [tab.id]
        : [];
    }),
  );

  const front = activeTab(focusedPane(layout));

  const setAway = (tabs: readonly TerminalTab[]): void => {
    setAwayState(tabs);
    kept.putAway(tabs.length > 0);
  };

  const host = (id: string): HTMLElement => {
    const existing = hosts.get(id);

    if (existing !== undefined) return existing;
    const made = document.createElement("div");

    made.className = props(styles.host).className ?? "";

    hosts.set(id, made);

    return made;
  };

  const fresh = (): TerminalTab => {
    const live = new Set([...shown, ...away].map((tab) => tab.id));

    for (const id of hosts.keys()) {
      if (!live.has(id)) hosts.delete(id);
    }

    return {
      kind: "terminal",
      id: crypto.randomUUID(),
      title: nextTerminalTitle([...shown, ...away].map((tab) => tab.title)),
    };
  };

  const start = (): void => {
    const tab = fresh();

    setAway([]);
    updateLayout((current) => {
      const back = away.length === 0 ? current : restoreTerminals(current, away, panes, newId);
      const home = listPanes(back.root).find((pane) =>
        pane.content.tabs.some((open) => open.kind === "terminal"),
      );

      return home === undefined
        ? showTerminals(back, [tab], newId)
        : insertTab(back, home.id, tab);
    });
  };

  const toggle = (): void => {
    if (shown.length > 0) {
      const hidden = hideTerminals(layout);

      setAway(shown);
      setPanes({ shown: layout, hidden });
      relayout(() => hidden);

      return;
    }

    if (away.length === 0) {
      start();

      return;
    }
    setAway([]);
    updateLayout((current) => restoreTerminals(current, away, panes, newId));
  };

  const retitle = (id: string, title: string): void => {
    updateLayout((current) => renameTerminal(current, id, title));
    kept.retitle(id, title);
    setAwayState((current) =>
      current.some((tab) => tab.id === id && tab.title !== title)
        ? current.map((tab) => (tab.id === id ? { ...tab, title } : tab))
        : current,
    );
  };

  return {
    open: shown.length > 0,
    host,
    toggle,
    create: start,
    fresh,
    sessions: (
      <Suspense fallback={null}>
        {[...shown, ...away].map((tab) => (
          <TerminalSession
            key={tab.id}
            connection={connection}
            folder={folder}
            host={host(tab.id)}
            visible={drawn.has(tab.id)}
            focused={front?.kind === "terminal" && front.id === tab.id}
            kept={() => kept.terminal(tab.id)}
            onTitle={(title) => retitle(tab.id, title)}
            onStart={(terminal) => kept.keep(tab, terminal)}
            onClose={() => kept.forget(tab.id)}
          />
        ))}
      </Suspense>
    ),
  };
}

const styles = create({
  host: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
});
