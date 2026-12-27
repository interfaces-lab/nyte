import type { MenuItem, Point } from "./menu.ts";

/** What the renderer asks of the window it runs in. */
export type Shell = {
  readonly showMenu: (items: readonly MenuItem[], at: Point) => void;
  readonly openBrowserTab: (path: string) => void;
  readonly revealInFinder: (path: string) => void;
  readonly copyText: (text: string) => void;
};
