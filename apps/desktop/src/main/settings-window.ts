import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type { Rect, Size } from "./code-window-layout.ts";
import { keptBounds } from "./kept-bounds.ts";

export const SETTINGS_WINDOW = { width: 1000, height: 720, minWidth: 720, minHeight: 480 } as const;

export interface SettingsWindowStart {
  readonly html: "settings.html";
  readonly title: "Settings";
  readonly bounds: Rect | Size;
  readonly minWidth: number;
  readonly minHeight: number;
}

export interface SettingsWindowHandle {
  isVisible(): boolean;
  isMinimized(): boolean;
  isFullScreen(): boolean;
  setFullScreen(fullscreen: boolean): void;
  restore(): void;
  show(): void;
  hide(): void;
  focus(): void;
  center(): void;
  getNormalBounds(): Rect;
  on(event: "close", listener: (event: { preventDefault(): void }) => void): unknown;
  on(event: "closed", listener: () => void): unknown;
  once(event: "leave-full-screen", listener: () => void): unknown;
  readonly webContents: { send(channel: string, ...args: unknown[]): void };
}

export interface SettingsWindowPorts<W extends SettingsWindowHandle> {
  readonly create: (start: SettingsWindowStart) => W;
  readonly kept: () => string | undefined;
  readonly keep: (text: string) => void;
  readonly workAreas: () => readonly Rect[];
  /** Whether closing the window hides it, still loaded, for the next time it opens. */
  readonly staysWarm: () => boolean;
}

export interface SettingsWindow<W> {
  /** Loads the window hidden, so opening it only has to show it. */
  warm(): void;
  open(page?: string): void;
  /** The page answers once when it has loaded, and once each time it has drawn itself to open. */
  ready(window: W): void;
  lost(window: W): void;
  has(window: W): boolean;
  parked(window: W): boolean;
}

interface Entry<W> {
  readonly window: W;
  loaded: boolean;
  open: boolean;
  asked: string | undefined;
}

const LEAST = { width: SETTINGS_WINDOW.minWidth, height: SETTINGS_WINDOW.minHeight };

export function startSettingsWindow<W extends SettingsWindowHandle>(
  ports: SettingsWindowPorts<W>,
): SettingsWindow<W> {
  let held: Entry<W> | undefined;

  const up = (window: W): boolean => window.isVisible() || window.isMinimized();

  const reveal = (window: W): void => {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };

  const askToDraw = (entry: Entry<W>): void => {
    const { asked, window } = entry;

    entry.asked = undefined;
    window.webContents.send(SHELL_CHANNELS.onActiveChange, true);
    window.webContents.send(SHELL_CHANNELS.onSettingsOpen, asked);
  };

  const park = (entry: Entry<W>): void => {
    entry.open = false;
    entry.window.hide();
    entry.window.webContents.send(SHELL_CHANNELS.onSettingsClose);
  };

  const create = (): Entry<W> => {
    const window = ports.create({
      html: "settings.html",
      title: "Settings",
      bounds: keptBounds(ports.kept(), ports.workAreas(), LEAST) ?? {
        width: SETTINGS_WINDOW.width,
        height: SETTINGS_WINDOW.height,
      },
      minWidth: SETTINGS_WINDOW.minWidth,
      minHeight: SETTINGS_WINDOW.minHeight,
    });
    const entry: Entry<W> = { window, loaded: false, open: false, asked: undefined };

    window.on("close", (event) => {
      if (!entry.open) return;
      const bounds = JSON.stringify(window.getNormalBounds());

      if (keptBounds(bounds, ports.workAreas(), LEAST) !== undefined) ports.keep(bounds);
      if (!ports.staysWarm()) return;
      event.preventDefault();

      if (window.isFullScreen()) {
        window.once("leave-full-screen", () => park(entry));
        window.setFullScreen(false);
      } else {
        park(entry);
      }
    });
    window.on("closed", () => {
      held = undefined;
    });

    return entry;
  };

  return {
    warm() {
      held ??= create();
    },
    open(page) {
      held ??= create();
      if (held.open && up(held.window)) reveal(held.window);
      held.open = true;
      held.asked = page ?? held.asked;
      if (held.loaded) askToDraw(held);
    },
    ready(window) {
      if (held?.window !== window) return;

      if (!held.loaded) {
        held.loaded = true;
        if (held.open) askToDraw(held);

        return;
      }

      if (!held.open || up(window)) return;
      if (
        keptBounds(JSON.stringify(window.getNormalBounds()), ports.workAreas(), LEAST) === undefined
      ) {
        window.center();
      }
      reveal(window);
    },
    lost(window) {
      if (held?.window === window) held.loaded = false;
    },
    has: (window) => held?.window === window,
    parked: (window) => held?.window === window && !held.open,
  };
}
