import { readFile } from "node:fs/promises";

import { createTerminal, loadEngine, restoreScreen, restoreTerminal } from "../index.ts";

import type {
  ColorScheme,
  KeyInput,
  Screen,
  Terminal,
  TerminalOptions,
  TerminalSettings,
} from "../index.ts";

export const wasmBytes = await readFile(new URL("../ghostty-vt.wasm", import.meta.url));

const engine = await loadEngine(wasmBytes);

const encoder = new TextEncoder();

const decoder = new TextDecoder();

export interface Recorded {
  readonly terminal: Terminal;
  readonly replies: string[];
  readonly titles: string[];
  readonly write: (text: string) => void;
  readonly onReply: (handler: (reply: string) => void) => void;
}

type SessionOptions = Partial<Omit<TerminalOptions, "effects">> & { readonly scheme?: ColorScheme };

export async function openTerminal(options: SessionOptions = {}): Promise<Recorded> {
  return record(options, (settings) =>
    createTerminal(engine, { cols: 80, rows: 24, ...settings, ...options }),
  );
}

export async function restoreSession(
  snapshot: Uint8Array,
  options: SessionOptions = {},
): Promise<Recorded> {
  return record(options, (settings) => restoreTerminal(engine, snapshot, settings));
}

export async function restoreScreenSession(screen: Uint8Array, size: number): Promise<Recorded> {
  return record({}, (settings) => restoreScreen(engine, screen, size, settings));
}

async function record(
  options: SessionOptions,
  open: (settings: TerminalSettings) => Promise<Terminal>,
): Promise<Recorded> {
  const replies: string[] = [];
  const titles: string[] = [];
  const handlers: ((reply: string) => void)[] = [];

  const terminal = await open({
    cell: { width: 8, height: 16 },
    scrollback: 10_000,
    palette: { foreground: 0xdd_dd_dd, background: 0x10_10_10, cursor: 0xff_ff_ff, ansi: [] },
    cursor: { style: "block", blink: false },
    newlineMode: false,
    ...options,
    effects: {
      reply: (bytes) => {
        const reply = decoder.decode(bytes);

        replies.push(reply);
        handlers.forEach((handler) => handler(reply));
      },
      title: (title) => titles.push(title),
      colorScheme: () => options.scheme ?? "dark",
    },
  });

  return {
    terminal,
    replies,
    titles,
    write: (text) => terminal.write(encoder.encode(text)),
    onReply: (handler) => handlers.push(handler),
  };
}

export function screenText(screen: Screen) {
  return Array.from({ length: screen.rows }, (_, y) =>
    Array.from({ length: screen.cols }, (_, x) => y * screen.cols + x)
      .filter((index) => screen.width[index] !== 0)
      .map((index) => screen.text(index) || " ")
      .join("")
      .trimEnd(),
  );
}

export function frameText(terminal: Terminal) {
  terminal.frame(true);

  return screenText(terminal.screen);
}

export function decode(bytes: Uint8Array) {
  return decoder.decode(bytes);
}

export function key(code: string, text: string, modifiers: Partial<KeyInput> = {}): KeyInput {
  return {
    action: "press",
    code,
    key: text,
    shift: false,
    ctrl: false,
    alt: false,
    meta: false,
    composing: false,
    optionAsAlt: false,
    ...modifiers,
  };
}
