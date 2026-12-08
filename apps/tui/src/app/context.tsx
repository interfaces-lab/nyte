import type { SyntaxStyle } from "@opentui/core";
import { createContext, createSignal, onCleanup, useContext } from "solid-js";
import type { Accessor } from "solid-js";
import type { ComposerOp } from "../model/effect.ts";
import type { CliTheme } from "../lib/theme.ts";
import type { Msg } from "../model/msg.ts";
import type { ScreenModel } from "../model/screen.ts";

/** What every component draws from: the derived screen, the way to say what the user did, and the theme. */
export interface App {
  readonly screen: Accessor<ScreenModel>;
  dispatch(msg: Msg): void;
  readonly theme: Accessor<CliTheme>;
  /** How code is coloured: `normal` for replies and tool output, `subtle` for thinking. */
  readonly syntax: Accessor<Syntax>;
  readonly attach: {
    composer(run: (op: ComposerOp) => void): () => void;
    scroll(run: (to: "page-up" | "page-down" | "latest") => void): () => void;
  };
}

export interface Syntax {
  readonly normal: SyntaxStyle;
  readonly subtle: SyntaxStyle;
}

const AppContext = createContext<App>();

export const AppProvider = AppContext.Provider;

export function useApp(): App {
  const app = useContext(AppContext);

  if (app === undefined) throw new Error("useApp needs an AppProvider above it.");

  return app;
}

/** The time, read again every `ms` while the component that reads it is mounted. */
export function useClock(ms: number): Accessor<number> {
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), ms);

  onCleanup(() => clearInterval(timer));

  return now;
}

/** Counts up every `ms` while the component that reads it is mounted. */
export function useTicker(ms: number): Accessor<number> {
  const [tick, setTick] = createSignal(0);
  const timer = setInterval(() => setTick((count) => count + 1), ms);

  onCleanup(() => clearInterval(timer));

  return tick;
}
