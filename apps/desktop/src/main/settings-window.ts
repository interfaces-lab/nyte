import { Type } from "typebox";
import { Value } from "typebox/value";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { fitBounds, insideRect } from "./code-window-layout.ts";
import type { Rect, Size } from "./code-window-layout.ts";

/** The Settings window's size the first time it opens, and the least it shrinks to. */
export const SETTINGS_WINDOW = { width: 1000, height: 720, minWidth: 720, minHeight: 480 } as const;

/** How the main process creates the Settings window: the page it loads, and where it goes. */
export interface SettingsWindowStart {
  /** The renderer page the window loads. */
  readonly html: "settings.html";
  readonly title: "Settings";
  /** The page's query, with `page` naming the settings page to open on. */
  readonly query: Readonly<Record<string, string>>;
  /** Where the window was when it last closed, or only a size, so the system centres it. */
  readonly bounds: Rect | Size;
  readonly minWidth: number;
  readonly minHeight: number;
}

/** The part of a `BrowserWindow` the Settings window uses. */
export interface SettingsWindowHandle {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  getNormalBounds(): Rect;
  on(event: "close", listener: () => void): unknown;
  on(event: "closed", listener: () => void): unknown;
  readonly webContents: { send(channel: string, ...args: unknown[]): void };
}

/** What {@link startSettingsWindow} needs from the main process. */
export interface SettingsWindowPorts<W extends SettingsWindowHandle> {
  /** Creates a hidden window on the renderer's Settings page. It shows once its page is ready. */
  readonly create: (start: SettingsWindowStart) => W;
  /** Returns what `keep` last saved, or `undefined` when nothing was saved. */
  readonly kept: () => string | undefined;
  /** Saves the window's bounds, as JSON text, for the next time it opens. */
  readonly keep: (text: string) => void;
  /** Returns the work area of each display connected now. */
  readonly workAreas: () => readonly Rect[];
}

/** The one Settings window that Nyte and Nyte Code share. */
export interface SettingsWindow<W> {
  /**
   * Opens the window on `page`, or on the page it last showed. When it is open already, it comes
   * to the front and turns to `page`.
   */
  open(page?: string): void;
  /**
   * Tells the Settings window that its page has drawn and the window shows. It then turns to any
   * page asked for while it loaded.
   */
  ready(window: W): void;
  /**
   * Tells the Settings window that its renderer is gone. A page asked for until the reloaded page
   * calls {@link SettingsWindow.ready} waits for it.
   */
  lost(window: W): void;
  /** Reports whether `window` is the Settings window. */
  has(window: W): boolean;
}

const KeptBounds = Type.Object({
  x: Type.Number(),
  y: Type.Number(),
  width: Type.Number({ minimum: SETTINGS_WINDOW.minWidth }),
  height: Type.Number({ minimum: SETTINGS_WINDOW.minHeight }),
});

/**
 * Reads the bounds the window had when it last closed, and fits them to the display its centre was
 * on. Returns `undefined` when nothing was kept, the text doesn't parse, or that display is gone.
 */
export function keptBounds(text: string | undefined, workAreas: readonly Rect[]): Rect | undefined {
  let parsed: unknown;

  try {
    parsed = text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }

  if (!Value.Check(KeptBounds, parsed)) return undefined;
  const { x, y, width, height } = parsed;
  const centre = { x: x + width / 2, y: y + height / 2 };
  const area = workAreas.find((each) => insideRect(centre, each));

  return area === undefined ? undefined : fitBounds({ x, y, width, height }, area);
}

/** Manages the Settings window. At most one is open, and its bounds carry over to the next launch. */
export function startSettingsWindow<W extends SettingsWindowHandle>(
  ports: SettingsWindowPorts<W>,
): SettingsWindow<W> {
  let shown: { readonly window: W; ready: boolean; asked: string | undefined } | undefined =
    undefined;

  const turnTo = (window: W, page: string): void =>
    window.webContents.send(SHELL_CHANNELS.onSettingsPage, page);

  const reveal = (window: W): void => {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };

  const create = (page: string | undefined): void => {
    const window = ports.create({
      html: "settings.html",
      title: "Settings",
      query: page === undefined ? {} : { page },
      bounds: keptBounds(ports.kept(), ports.workAreas()) ?? {
        width: SETTINGS_WINDOW.width,
        height: SETTINGS_WINDOW.height,
      },
      minWidth: SETTINGS_WINDOW.minWidth,
      minHeight: SETTINGS_WINDOW.minHeight,
    });
    const entry = { window, ready: false, asked: undefined };

    shown = entry;
    window.on("close", () => {
      if (window.isDestroyed()) return;
      const bounds = JSON.stringify(window.getNormalBounds());

      if (keptBounds(bounds, ports.workAreas()) !== undefined) ports.keep(bounds);
    });
    window.on("closed", () => {
      if (shown === entry) shown = undefined;
    });
  };

  return {
    open(page) {
      if (shown === undefined || shown.window.isDestroyed()) {
        create(page);

        return;
      }

      if (!shown.ready) {
        shown.asked = page ?? shown.asked;

        return;
      }

      reveal(shown.window);
      if (page !== undefined) turnTo(shown.window, page);
    },
    ready(window) {
      if (shown?.window !== window || shown.ready) return;
      shown.ready = true;

      const { asked } = shown;

      shown.asked = undefined;
      if (asked !== undefined) turnTo(window, asked);
    },
    lost(window) {
      if (shown?.window === window) shown.ready = false;
    },
    has: (window) => shown?.window === window,
  };
}
