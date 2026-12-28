import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import { persisted } from "./persisted.ts";
import type { Persisted } from "./persisted.ts";

const EDITOR = "nyte.desktop.editor.v1";

type EditorSwitch =
  | "lineNumbers"
  | "wordWrap"
  | "inlayHints"
  | "gitBlame"
  | "outline"
  | "formatOnSave"
  | "autoSave";

const SWITCHES: Readonly<
  Record<EditorSwitch, { readonly legacy?: string; readonly fallback: boolean }>
> = {
  lineNumbers: { legacy: "nyte.desktop.code.line-numbers.v1", fallback: true },
  wordWrap: { legacy: "nyte.desktop.code.word-wrap.v1", fallback: true },
  inlayHints: { fallback: true },
  gitBlame: { legacy: "nyte.desktop.editor.git-blame.v1", fallback: false },
  outline: { legacy: "nyte.desktop.editor.outline.v1", fallback: true },
  formatOnSave: { fallback: true },
  autoSave: { fallback: false },
};

const NAMES = Object.keys(SWITCHES).filter((name): name is EditorSwitch =>
  Object.hasOwn(SWITCHES, name),
);

export function migrateEditorSettings(area: Storage): void {
  if (area.getItem(EDITOR) !== null) return;
  const moved: Partial<Record<EditorSwitch, boolean>> = {};

  for (const name of NAMES) {
    const legacy = SWITCHES[name].legacy;
    if (legacy === undefined) continue;
    const raw = area.getItem(legacy);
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
  for (const name of NAMES) {
    const legacy = SWITCHES[name].legacy;
    if (legacy !== undefined) area.removeItem(legacy);
  }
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

function editorSetting<T>(
  name: string,
  fallback: T,
  holds: (value: unknown) => value is T,
): Persisted<T> {
  const read = (): T => {
    const value = stored.get()[name];

    return holds(value) ? value : fallback;
  };

  return {
    get: read,
    set: (value) => stored.set({ ...stored.get(), [name]: value }),
    subscribe: stored.subscribe,
  };
}

function editorSwitch(name: EditorSwitch): Persisted<boolean> {
  return editorSetting(
    name,
    SWITCHES[name].fallback,
    (value): value is boolean => typeof value === "boolean",
  );
}

export const editorSettings = {
  lineNumbers: editorSwitch("lineNumbers"),
  wordWrap: editorSwitch("wordWrap"),
  inlayHints: editorSwitch("inlayHints"),
  gitBlame: editorSwitch("gitBlame"),
  outline: editorSwitch("outline"),
  formatOnSave: editorSwitch("formatOnSave"),
  autoSave: editorSwitch("autoSave"),
  /** How long a document goes unedited before auto save saves it, in milliseconds. */
  autoSaveDelay: editorSetting(
    "autoSaveDelay",
    2000,
    (value): value is number => typeof value === "number",
  ),
} as const satisfies Record<EditorSwitch, Persisted<boolean>> &
  Record<"autoSaveDelay", Persisted<number>>;

export function useEditorSetting(setting: Persisted<boolean>): boolean {
  return useSyncExternalStore(setting.subscribe, setting.get, setting.get);
}
