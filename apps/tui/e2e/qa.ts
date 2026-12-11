import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { IdChat } from "@nyte-ai/sdk/server";
import { mountTui } from "./app.ts";
import type { Screen, Tui } from "./app.ts";
import { seed } from "./stack.ts";
import type { ScriptedTurn, Stack } from "./stack.ts";

/** The screen `bun test` plays every interaction on. */
export const OFFSCREEN: Screen = { kind: "offscreen", width: 100, height: 40 };

const WAIT_MS = 30_000;

const KEYS = {
  enter: (tui: Tui) => tui.keys.pressEnter(),
  tab: (tui: Tui) => tui.keys.pressTab(),
  escape: (tui: Tui) => tui.keys.pressEscape(),
  backspace: (tui: Tui) => tui.keys.pressBackspace(),
  up: (tui: Tui) => tui.keys.pressArrow("up"),
  down: (tui: Tui) => tui.keys.pressArrow("down"),
  left: (tui: Tui) => tui.keys.pressArrow("left"),
  right: (tui: Tui) => tui.keys.pressArrow("right"),
  space: (tui: Tui) => tui.keys.pressKey(" "),
  pageup: (tui: Tui) => tui.keys.pressKey("\u001B[5~"),
  pagedown: (tui: Tui) => tui.keys.pressKey("\u001B[6~"),
  "ctrl+home": (tui: Tui) => tui.keys.pressKey("\u001B[1;5H"),
  "ctrl+end": (tui: Tui) => tui.keys.pressKey("\u001B[1;5F"),
  "ctrl+enter": (tui: Tui) => tui.keys.pressEnter({ ctrl: true }),
  "ctrl+c": (tui: Tui) => tui.keys.pressKey("c", { ctrl: true }),
  "ctrl+d": (tui: Tui) => tui.keys.pressKey("d", { ctrl: true }),
  "ctrl+g": (tui: Tui) => tui.keys.pressKey("g", { ctrl: true }),
  "ctrl+k": (tui: Tui) => tui.keys.pressKey("k", { ctrl: true }),
  "ctrl+o": (tui: Tui) => tui.keys.pressKey("o", { ctrl: true }),
  "ctrl+q": (tui: Tui) => tui.keys.pressKey("q", { ctrl: true }),
  "ctrl+r": (tui: Tui) => tui.keys.pressKey("r", { ctrl: true }),
  "ctrl+s": (tui: Tui) => tui.keys.pressKey("s", { ctrl: true }),
  "ctrl+u": (tui: Tui) => tui.keys.pressKey("u", { ctrl: true }),
  "ctrl+x": (tui: Tui) => tui.keys.pressKey("x", { ctrl: true }),
} as const;

export type Key = keyof typeof KEYS;

const PRESSES: ReadonlyMap<string, (tui: Tui) => void> = new Map(Object.entries(KEYS));

/** What an interaction does, step by step. Each step waits for the screen or the server it names. */
export interface Qa {
  readonly stack: Stack;
  /** The git repository the interaction works in, its own. */
  readonly folder: string;
  /** The chat it opened with, or the new chat the screen starts on. */
  readonly chat: IdChat;
  readonly tui: Tui;
  type(text: string): Promise<void>;
  /** Presses a key, or a plain letter as a dialog's action. */
  press(key: Key | (string & {})): Promise<void>;
  /** Waits until the screen shows `text`. */
  sees(text: string): Promise<void>;
  /** Waits until a row of the screen holds `line` and nothing else. */
  seesLine(line: string): Promise<void>;
  /** Waits until the screen no longer shows `text`. */
  lacks(text: string): Promise<void>;
  /** Waits until `holds` answers true, such as what the server reads back. */
  expect(what: string, holds: () => boolean | Promise<boolean>): Promise<void>;
  /** Opens the command palette and runs the command labelled `label`. */
  command(label: string): Promise<void>;
}

/** One thing a person does with the TUI, played the same way by `bun test` and by `qa:show`. */
export interface Interaction {
  readonly name: string;
  /** Turns a seeded chat already holds. Without them the screen opens on a new chat. */
  readonly seed?: readonly ScriptedTurn[];
  /** Files written into the repository before the screen opens, left uncommitted. */
  readonly files?: Readonly<Record<string, string>>;
  /** Gives the repository a remote, a bare repository of its own named origin. */
  readonly remote?: true;
  /** What the external editor gives back when Ctrl+G opens it. */
  readonly edited?: string;
  play(qa: Qa): Promise<void>;
}

/** Told about each step once it holds, with the screen as it is then. `qa:show` pauses on it. */
export type Watch = (step: string, tui: Tui) => Promise<void>;

export interface Playing {
  readonly screen?: Screen;
  readonly watch?: Watch;
  /** Stops the interaction at its next step or wait. */
  readonly signal?: AbortSignal;
}

let repositories = 0;

function repository(stack: Stack, interaction: Interaction): string {
  repositories += 1;
  const folder = mkdtempSync(join(dirname(stack.home), `repo-${String(repositories)}-`));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: folder, env, stdio: "ignore" });
  };

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Nyte");
  git("config", "user.email", "qa@nyte.invalid");
  writeFileSync(join(folder, "README.md"), "# A project for Nyte to look at\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "start");

  if (interaction.remote !== undefined) {
    const origin = `${folder}.git`;

    execFileSync("git", ["init", "-q", "--bare", origin], { env, stdio: "ignore" });
    git("remote", "add", "origin", origin);
  }

  for (const [path, text] of Object.entries(interaction.files ?? {})) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }

  return folder;
}

async function until(
  tui: Tui,
  what: string,
  holds: () => boolean | Promise<boolean>,
  signal: AbortSignal | undefined,
): Promise<void> {
  const deadline = Date.now() + WAIT_MS;

  for (;;) {
    signal?.throwIfAborted();
    await tui.settle();

    if (await holds()) return;

    if (Date.now() > deadline) {
      throw new Error(
        `${what} never held in ${String(WAIT_MS / 1000)} s. The screen:\n${tui.frame()}`,
      );
    }

    await sleep(20, undefined, { signal });
  }
}

export function hasLine(frame: string, line: string): boolean {
  return frame.split("\n").some((row) => row.replace(/[█▐▌▄▀]\s*$/u, "").trim() === line);
}

/** Plays one interaction on a fresh repository and screen, telling `watch` about each step. */
export async function play(
  stack: Stack,
  interaction: Interaction,
  { screen = OFFSCREEN, watch = async () => undefined, signal }: Playing = {},
): Promise<void> {
  signal?.throwIfAborted();
  const folder = repository(stack, interaction);
  const seeded =
    interaction.seed === undefined
      ? undefined
      : await seed({ ...stack, folder }, interaction.name, interaction.seed);
  const tui = await mountTui(stack, {
    chat: seeded,
    folder,
    edited: interaction.edited,
    screen,
  });

  const step = async (label: string, act: () => unknown): Promise<void> => {
    signal?.throwIfAborted();
    await act();
    await tui.settle();
    await watch(label, tui);
  };

  const qa: Qa = {
    stack,
    folder,
    chat: seeded ?? tui.app.store.state().chat.id,
    tui,
    type: (text) => step(`type ${JSON.stringify(text)}`, () => tui.type(text)),
    press: (key) =>
      step(`press ${key}`, () => {
        const named = PRESSES.get(key);

        if (named === undefined) tui.keys.pressKey(key);
        else named(tui);
      }),
    sees: (text) =>
      step(`sees ${JSON.stringify(text)}`, () =>
        until(
          tui,
          `The screen showing ${JSON.stringify(text)}`,
          () => tui.frame().includes(text),
          signal,
        ),
      ),
    seesLine: (line) =>
      step(`sees the line ${JSON.stringify(line)}`, () =>
        until(
          tui,
          `A row of only ${JSON.stringify(line)}`,
          () => hasLine(tui.frame(), line),
          signal,
        ),
      ),
    lacks: (text) =>
      step(`no longer sees ${JSON.stringify(text)}`, () =>
        until(
          tui,
          `The screen dropping ${JSON.stringify(text)}`,
          () => !tui.frame().includes(text),
          signal,
        ),
      ),
    expect: (what, holds) => step(what, () => until(tui, what, holds, signal)),
    async command(label) {
      await qa.press("ctrl+k");
      await qa.sees("Commands");
      await qa.type(label);
      await qa.sees(`❯ ${label}`);
      await qa.press("enter");
    },
  };

  try {
    await tui.settle();
    await watch("opened", tui);
    await interaction.play(qa);
  } finally {
    await tui.close();
  }
}
