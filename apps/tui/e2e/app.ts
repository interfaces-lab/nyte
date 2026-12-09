import { open } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { NativeSession } from "@opentui/core";
import type { CliRenderer } from "@opentui/core";
import { createMockKeys, createTestRenderer } from "@opentui/core/testing";
import { mountApp } from "../src/app/mount.ts";
import { openTuiRenderer } from "../src/services/rendering.ts";
import { registerSyntaxParsers } from "../src/services/syntax-parsers.ts";
import type { MountedApp } from "../src/app/mount.ts";
import { createHandle, uuidIds } from "../src/effects/ports.ts";
import type { TerminalPort } from "../src/effects/ports.ts";
import type { Stack } from "./stack.ts";

/** What the app asked of the terminal, which a test reads back. */
export interface TerminalCalls {
  readonly titles: string[];
  readonly notifications: { readonly title: string; readonly body: string }[];
  readonly copied: string[];
  readonly opened: string[];
}

/**
 * Where the app draws: an offscreen test renderer of a fixed size, or the real terminal,
 * full screen, through the renderer `nyte` itself opens, reading keys from `input`.
 */
export type Screen =
  | { readonly kind: "offscreen"; readonly width: number; readonly height: number }
  | { readonly kind: "terminal"; readonly input: NodeJS.ReadStream };

export type Keys = ReturnType<typeof createMockKeys>;

export interface Tui {
  readonly renderer: CliRenderer;
  readonly app: MountedApp;
  readonly terminal: TerminalCalls;
  /** Sends keys to the app as the terminal would. */
  readonly keys: Keys;
  /** The screen as text, one line per row. */
  frame(): string;
  /** Waits for the screen to draw what has happened so far. */
  settle(): Promise<void>;
  type(text: string): Promise<void>;
  close(): Promise<void>;
}

interface Surface {
  readonly renderer: CliRenderer;
  readonly keys: Keys;
  readonly frame: () => string;
  readonly settle: () => Promise<void>;
  readonly close: () => Promise<void>;
}

async function offscreen(width: number, height: number): Promise<Surface> {
  const setup = await createTestRenderer({ width, height });

  return {
    renderer: setup.renderer,
    keys: setup.mockInput,
    frame: () => setup.captureCharFrame(),
    settle: () => setup.renderOnce(),
    close: async () => {
      await setup.dispose();
    },
  };
}

async function terminal(input: NodeJS.ReadStream): Promise<Surface> {
  const renderer = await openTuiRenderer(input, process.stdout, new NativeSession(process.stdout));
  const decoder = new TextDecoder();

  return {
    renderer,
    keys: createMockKeys(renderer),
    frame: () => decoder.decode(renderer.currentRenderBuffer.getRealCharBytes(true)),
    settle: async () => {
      renderer.requestRender();
      await renderer.idle();
    },
    close: async () => {
      renderer.destroy();
      await renderer.closed.catch(() => undefined);
    },
  };
}

/**
 * Mounts the real app, the same tree `runTui` mounts, on `screen`, connected to the stack's
 * server, with `chat` on screen, or a new chat when it is left out.
 */
export async function mountTui(
  stack: Stack,
  options: {
    readonly chat?: IdChat;
    readonly folder?: string;
    /** What the external editor gives back when Ctrl+G opens it. */
    readonly edited?: string;
    readonly screen?: Screen;
  } = {},
): Promise<Tui> {
  registerSyntaxParsers();
  const screen = options.screen ?? { kind: "offscreen", width: 100, height: 40 };
  const surface =
    screen.kind === "offscreen"
      ? await offscreen(screen.width, screen.height)
      : await terminal(screen.input);
  const connection = open(localSocket(stack.socket));
  const calls: TerminalCalls = { titles: [], notifications: [], copied: [], opened: [] };

  const port: TerminalPort = {
    setTitle: (title) => calls.titles.push(title),
    programStatus: () => undefined,
    programResume: () => undefined,
    notify: (title, body) => calls.notifications.push({ title, body }),
    copy: (text) => calls.copied.push(text),
    open: (url) => calls.opened.push(url),
    edit: async () => options.edited ?? null,
  };

  const ids = uuidIds();
  const app = mountApp(
    surface.renderer,
    { connection, terminal: port, composer: createHandle(), scroll: createHandle(), ids },
    {
      cwd: options.folder ?? stack.folder,
      target: options.chat ?? ids.chat(),
      created: options.chat !== undefined,
      resumeLatest: false,
      model: null,
      thinking: null,
      browser: "host",
    },
  );

  return {
    renderer: surface.renderer,
    app,
    terminal: calls,
    keys: surface.keys,
    frame: surface.frame,
    settle: surface.settle,
    type: (text) => surface.keys.typeText(text),
    async close() {
      app.close();
      connection.close();
      await surface.close();
    },
  };
}
