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
 * Moves the switches Nyte Code and the Editor tab kept apart into the one record both read, once:
 * nothing moves when the record is there already.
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

if (globalThis.window !== undefined) {
  void Promise.try(() => migrateEditorSettings(window.localStorage)).catch(() => undefined);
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
 * The switches both editors share, Nyte Code's and the Editor tab in Nyte: line numbers and word
 * wrap, Git blame for the caret's line in the status bar, and the outline under the explorer.
 */
export const editorSettings = {
  lineNumbers: editorSwitch("lineNumbers"),
  wordWrap: editorSwitch("wordWrap"),
  gitBlame: editorSwitch("gitBlame"),
  outline: editorSwitch("outline"),
} as const satisfies Record<EditorSwitch, Persisted<boolean>>;

export function useEditorSetting(setting: Persisted<boolean>): boolean {
  return useSyncExternalStore(setting.subscribe, setting.get, setting.get);
}
