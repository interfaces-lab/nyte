import type { Connection } from "@nyte-ai/sdk/connect";
import { create, props } from "@stylexjs/stylex";
import { lazy, Suspense, useState } from "react";
import type { ReactElement } from "react";
import {
  activeTab,
  hideTerminals,
  insertTab,
  listPanes,
  renameTerminal,
  showTerminals,
  terminalTabs,
} from "./split-layout.ts";
import type { SplitLayout, TerminalTab } from "./split-layout.ts";

const TerminalSession = lazy(async () => ({
  default: (await import("./terminal-session.tsx")).TerminalSession,
}));

/** The lowest "Terminal N" no open terminal has, so the count starts over once they are closed. */
export function nextTerminalTitle(titles: readonly string[]): string {
  const taken = new Set(titles);
  let number = 1;

  while (taken.has(`Terminal ${String(number)}`)) number += 1;

  return `Terminal ${String(number)}`;
}

export interface Terminals {
  /** Whether any pane has a terminal's tab. */
  readonly open: boolean;
  /** The element the terminal with this ID draws in, for the pane showing its tab to take in. */
  readonly host: (id: string) => HTMLElement;
  /** Puts every terminal away with its shell running, or brings them back along the bottom edge. */
  readonly toggle: () => void;
  /** Starts one more terminal, beside the ones that show. */
  readonly create: () => void;
  /** A terminal with no tab yet, for a split of a terminal's pane: one shell shows in one pane. */
  readonly fresh: () => TerminalTab;
  /** The shells themselves, to render once in the window. */
  readonly sessions: ReactElement;
}

/**
 * A window's terminals. Each is a tab of the editor's layout, so it opens along the bottom edge and
 * drags to any pane or edge a file does; its shell runs for as long as the tab exists, in whichever
 * pane it shows and while put away.
 */
export function useTerminals({
  connection,
  folder,
  layout,
  hidden,
  updateLayout,
  newId,
  onShow,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly layout: SplitLayout;
  /** The layout itself is out of sight, so no terminal draws. */
  readonly hidden: boolean;
  readonly updateLayout: (change: (current: SplitLayout) => SplitLayout) => void;
  readonly newId: () => string;
  readonly onShow: () => void;
}): Terminals {
  const [away, setAway] = useState<readonly TerminalTab[]>([]);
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

  const host = (id: string): HTMLElement => {
    const kept = hosts.get(id);

    if (kept !== undefined) return kept;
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

    onShow();
    setAway([]);
    updateLayout((current) => {
      const home = listPanes(current.root).find((pane) =>
        pane.content.tabs.some((open) => open.kind === "terminal"),
      );

      return home === undefined
        ? showTerminals(current, [...away, tab], newId)
        : insertTab(current, home.id, tab);
    });
  };

  const toggle = (): void => {
    if (shown.length > 0) {
      setAway(shown);
      updateLayout(hideTerminals);

      return;
    }

    if (away.length === 0) {
      start();

      return;
    }
    onShow();
    setAway([]);
    updateLayout((current) => showTerminals(current, away, newId));
  };

  const retitle = (id: string, title: string): void => {
    updateLayout((current) => renameTerminal(current, id, title));
    setAway((current) =>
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
            visible={!hidden && drawn.has(tab.id)}
            onTitle={(title) => retitle(tab.id, title)}
          />
        ))}
      </Suspense>
    ),
  };
}

const styles = create({
  host: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
});
