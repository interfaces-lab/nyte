import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";
import type { Persisted } from "../lib/persisted.ts";

const EDITOR = "nyte.desktop.editor.v1";

const SWITCHES = {
  lineNumbers: { legacy: "nyte.desktop.code.line-numbers.v1", fallback: true },
  wordWrap: { legacy: "nyte.desktop.code.word-wrap.v1", fallback: true },
  gitBlame: { legacy: "nyte.desktop.editor.git-blame.v1", fallback: false },
  outline: { legacy: "nyte.desktop.editor.outline.v1", fallback: true },
} as const;

type EditorSwitch = keyof typeof SWITCHES;

const NAMES = Object.keys(SWITCHES).filter((name): name is EditorSwitch =>
  Object.hasOwn(SWITCHES, name),
);

/**
 * Moves the switches that Nyte Code and the Editor tab stored under separate keys into the one
 * record both read, then removes the separate keys. Does nothing once the record exists.
 */
export function migrateEditorSettings(area: Storage): void {
  if (area.getItem(EDITOR) !== null) return;
  const moved: Partial<Record<EditorSwitch, boolean>> = {};

  for (const name of NAMES) {
    const raw = area.getItem(SWITCHES[name].legacy);
    let value: unknown;

    try {
      value = raw === null ? undefined : JSON.parse(raw);
    } catch {
      value = undefined;
    }
    if (typeof value === "boolean") moved[name] = value;
  }

  if (Object.keys(moved).length === 0) return;
  area.setItem(EDITOR, JSON.stringify(moved));
  for (const name of NAMES) area.removeItem(SWITCHES[name].legacy);
}

const APPEARANCE = "nyte:appearance:v1";

function readRecord(area: Storage, key: string): Readonly<Record<string, unknown>> | undefined {
  const raw = area.getItem(key);
  let value: unknown;

  try {
    value = raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }

  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

/**
 * Word wrap is one switch for the editors and chat code blocks. When the editor record has no
 * word wrap value, it takes the chat's code block switch. A value set in the editor wins.
 */
export function mergeWordWrap(area: Storage): void {
  const editor = readRecord(area, EDITOR) ?? {};
  const chat = readRecord(area, APPEARANCE)?.["codeBlockWordWrap"];

  if (typeof editor["wordWrap"] === "boolean" || typeof chat !== "boolean") return;
  area.setItem(EDITOR, JSON.stringify({ ...editor, wordWrap: chat }));
}

if (globalThis.window !== undefined) {
  void Promise.try(() => {
    migrateEditorSettings(window.localStorage);
    mergeWordWrap(window.localStorage);
  }).catch(() => undefined);
}

const NOTHING_STORED: Readonly<Record<string, unknown>> = {};

const stored = persisted(EDITOR, Type.Record(Type.String(), Type.Unknown()), NOTHING_STORED);

function editorSwitch(name: EditorSwitch): Persisted<boolean> {
  const read = (): boolean => {
    const value = stored.get()[name];

    return typeof value === "boolean" ? value : SWITCHES[name].fallback;
  };

  return {
    get: read,
    set: (value) => stored.set({ ...stored.get(), [name]: value }),
    subscribe: stored.subscribe,
  };
}

/**
 * The switches that Nyte Code's editor and Nyte's Editor tab share: line numbers, word wrap
 * (which chat code blocks follow too), Git blame for the caret's line in the status bar, and the
 * outline under the explorer.
 */
export const editorSettings = {
  lineNumbers: editorSwitch("lineNumbers"),
  wordWrap: editorSwitch("wordWrap"),
  gitBlame: editorSwitch("gitBlame"),
  outline: editorSwitch("outline"),
} as const satisfies Record<EditorSwitch, Persisted<boolean>>;

/** Reads one of the {@link editorSettings} and re-renders when it changes. */
export function useEditorSetting(setting: Persisted<boolean>): boolean {
  return useSyncExternalStore(setting.subscribe, setting.get, setting.get);
}
