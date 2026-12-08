import { setTimeout as sleep } from "node:timers/promises";
import { open } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { createTestRenderer } from "@opentui/core/testing";
import type { TestRendererSetup } from "@opentui/core/testing";
import { mountApp } from "../src/app/mount.ts";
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

export interface Tui {
  readonly setup: TestRendererSetup;
  readonly app: MountedApp;
  readonly terminal: TerminalCalls;
  /** The screen as text, one line per row. */
  frame(): string;
  /** Waits until the screen shows `text`, and answers the screen. */
  shows(text: string): Promise<string>;
  /** Waits until a row of the screen holds `line` and nothing else, and answers the screen. */
  showsLine(line: string): Promise<string>;
  type(text: string): Promise<void>;
  close(): Promise<void>;
}

const WAIT_MS = 30_000;

async function until(
  setup: TestRendererSetup,
  what: string,
  wanted: (frame: string) => boolean,
): Promise<string> {
  const deadline = Date.now() + WAIT_MS;

  for (;;) {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();

    if (wanted(frame)) return frame;

    if (Date.now() > deadline) {
      throw new Error(
        `The screen never showed ${what} in ${String(WAIT_MS / 1000)} s. It showed:\n${frame}`,
      );
    }

    await sleep(20);
  }
}

/**
 * Mounts the real app, the same tree `runTui` mounts, on a test renderer of `width` × `height`,
 * connected to the stack's server, with `chat` on screen, or a new chat when it is left out.
 */
export async function mountTui(
  stack: Stack,
  options: { readonly chat?: IdChat; readonly width?: number; readonly height?: number } = {},
): Promise<Tui> {
  registerSyntaxParsers();
  const setup = await createTestRenderer({
    width: options.width ?? 100,
    height: options.height ?? 40,
  });
  const connection = open(localSocket(stack.socket));
  const calls: TerminalCalls = { titles: [], notifications: [], copied: [], opened: [] };

  const terminal: TerminalPort = {
    setTitle: (title) => calls.titles.push(title),
    programStatus: () => undefined,
    programResume: () => undefined,
    notify: (title, body) => calls.notifications.push({ title, body }),
    copy: (text) => calls.copied.push(text),
    open: (url) => calls.opened.push(url),
    edit: async () => null,
  };

  const ids = uuidIds();
  const app = mountApp(
    setup.renderer,
    { connection, terminal, composer: createHandle(), scroll: createHandle(), ids },
    {
      cwd: stack.folder,
      target: options.chat ?? ids.chat(),
      created: options.chat !== undefined,
      resumeLatest: false,
      model: null,
      thinking: null,
      browser: "host",
    },
  );

  return {
    setup,
    app,
    terminal: calls,
    frame: () => setup.captureCharFrame(),
    shows: (text) =>
      until(setup, `the text ${JSON.stringify(text)}`, (frame) => frame.includes(text)),
    showsLine: (line) =>
      until(setup, `a row of only ${JSON.stringify(line)}`, (frame) =>
        frame.split("\n").some((row) => row.replace(/[█▐▌]\s*$/u, "").trim() === line),
      ),
    type: (text) => setup.mockInput.typeText(text),
    async close() {
      app.close();
      connection.close();
      await setup.dispose();
    },
  };
}
