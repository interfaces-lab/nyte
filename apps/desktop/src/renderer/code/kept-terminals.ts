import type { IdTerminal } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { TerminalTab } from "./split-layout.ts";

const KEY = "nyte.code.window:terminals";

const Kept = Type.Object({
  folder: Type.String(),
  away: Type.Boolean(),
  terminals: Type.Array(
    Type.Object({ tab: Type.String(), title: Type.String(), terminal: Type.String() }),
  ),
});

type KeptRecord = Static<typeof Kept>;

type StorageArea = Pick<Storage, "getItem" | "setItem">;

/** A terminal tab of this window and the shell it shows. */
export interface KeptTerminal {
  /** The tab, with its ID and title. */
  readonly tab: TerminalTab;
  /** The server's terminal the tab shows. */
  readonly terminal: IdTerminal;
}

/**
 * A Code window's terminals, kept in its session storage: a reload leaves their shells running,
 * and the page that loads again shows the same tabs on the same shells.
 */
export interface KeptTerminals {
  /** The tabs kept for this folder, and whether they were put away. */
  readonly read: () => { readonly away: boolean; readonly terminals: readonly KeptTerminal[] };
  /** The shell the tab shows, when a page before this one started it. */
  readonly terminal: (tab: string) => IdTerminal | undefined;
  /** The tab shows `terminal`, its first shell or the one a restart made. */
  readonly keep: (tab: TerminalTab, terminal: IdTerminal) => void;
  /** The tab was renamed to `title`. */
  readonly retitle: (tab: string, title: string) => void;
  /** The tab closed, and its shell stops with it. */
  readonly forget: (tab: string) => void;
  /** The terminals were put away with their shells running, when `away` is true, or brought back. */
  readonly putAway: (away: boolean) => void;
}

/**
 * The terminals kept in `area`, usually the window's `sessionStorage`, for `folder`. Records kept for another
 * folder read as empty. Writes that fail, such as when storage is full, are dropped.
 */
export function keptTerminals(area: StorageArea | undefined, folder: string): KeptTerminals {
  const load = (): KeptRecord => {
    let value: unknown;

    try {
      const raw = area?.getItem(KEY) ?? null;

      value = raw === null ? undefined : JSON.parse(raw);
    } catch {
      value = undefined;
    }

    return Value.Check(Kept, value) && value.folder === folder
      ? value
      : { folder, away: false, terminals: [] };
  };

  const change = (next: (current: KeptRecord) => KeptRecord): boolean => {
    try {
      area?.setItem(KEY, JSON.stringify(next(load())));
    } catch {
      return false;
    }

    return true;
  };

  return {
    read: () => {
      const { away, terminals } = load();

      return {
        away,
        terminals: terminals.map((kept) => ({
          tab: { kind: "terminal", id: kept.tab, title: kept.title },
          terminal: kept.terminal,
        })),
      };
    },
    terminal: (tab) => load().terminals.find((kept) => kept.tab === tab)?.terminal,
    keep: (tab, terminal) =>
      change((current) => {
        const entry = { tab: tab.id, title: tab.title, terminal };
        const at = current.terminals.findIndex((kept) => kept.tab === tab.id);

        return {
          ...current,
          terminals:
            at === -1
              ? [...current.terminals, entry]
              : current.terminals.map((kept, index) => (index === at ? entry : kept)),
        };
      }),
    retitle: (tab, title) =>
      change((current) => ({
        ...current,
        terminals: current.terminals.map((kept) => (kept.tab === tab ? { ...kept, title } : kept)),
      })),
    forget: (tab) =>
      change((current) => ({
        ...current,
        terminals: current.terminals.filter((kept) => kept.tab !== tab),
      })),
    putAway: (away) => change((current) => ({ ...current, away })),
  };
}
