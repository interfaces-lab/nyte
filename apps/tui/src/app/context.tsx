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
  readonly syntax: Accessor<SyntaxStyle>;
  readonly attach: {
    composer(run: (op: ComposerOp) => void): () => void;
    scroll(run: (to: "page-up" | "page-down" | "latest") => void): () => void;
  };
}

const AppContext = createContext<App>();

export const AppProvider = AppContext.Provider;

export function useApp(): App {
  const app = useContext(AppContext);

  if (app === undefined) throw new Error("useApp needs an AppProvider above it.");

  return app;
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** A spinner's current frame, ticking while the component that reads it is mounted. */
export function useSpinner(): Accessor<string> {
  const [frame, setFrame] = createSignal(0);
  const timer = setInterval(() => setFrame((count) => (count + 1) % SPINNER.length), 80);

  onCleanup(() => clearInterval(timer));

  return () => SPINNER[frame()] ?? "";
}
