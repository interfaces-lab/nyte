import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import type { ShellTheme } from "../../shared/bridge-contract.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { persisted } from "../lib/persisted.ts";
import { subscribeSystemTransparency, systemReducesTransparency } from "./appearance.ts";
import { CodeFontSchema, UiFontSchema } from "./fonts.ts";
import type { CodeFont, UiFont } from "./fonts.ts";
import { ThemeChoicesSchema, VscodeThemeSchema, findTheme } from "./vscode-theme.ts";
import type { VscodeTheme } from "./vscode-theme.ts";

const APPEARANCE = "nyte:appearance:v1";

const StoredRecord = Type.Record(Type.String(), Type.Unknown());

const NOTHING_STORED: Static<typeof StoredRecord> = {};

const stored = persisted(APPEARANCE, StoredRecord, NOTHING_STORED);

export interface Preference<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function definePreference<S extends TSchema>(
  field: string,
  schema: S,
  fallback: Static<S>,
): Preference<Static<S>> {
  let read: { readonly from: unknown; readonly value: Static<S> } = {
    from: undefined,
    value: fallback,
  };

  return {
    get: () => {
      const from = stored.get()[field];

      if (read.from !== from) read = { from, value: Value.Check(schema, from) ? from : fallback };

      return read.value;
    },
    set: (value) => stored.set({ ...stored.get(), [field]: value }),
    subscribe: stored.subscribe,
  };
}

export const CHAT_WIDTH = { min: 600, max: 1600, step: 20 } as const;

const integer = (minimum: number, maximum: number) => Type.Integer({ minimum, maximum });

export const preferences = {
  theme: definePreference("theme", Type.Enum(["system", "light", "dark"]), "system"),
  pointerCursors: definePreference("pointerCursors", Type.Boolean(), false),
  tintHue: definePreference("tintHue", integer(0, 360), 250),
  tintIntensity: definePreference("tintIntensity", integer(0, 100), 0),
  themes: definePreference("themes", ThemeChoicesSchema, {
    light: { source: "nyte" },
    dark: { source: "nyte" },
  }),
  importedThemes: definePreference("importedThemes", Type.Array(VscodeThemeSchema), []),
  uiFont: definePreference("uiFont", UiFontSchema, "inter"),
  codeFont: definePreference("codeFont", CodeFontSchema, "system"),
  uiFontSize: definePreference("uiFontSize", integer(12, 16), 13),
  codeFontSize: definePreference("codeFontSize", integer(11, 15), 12),
  fontSmoothing: definePreference(
    "fontSmoothing",
    Type.Enum(["antialiased", "auto"]),
    "antialiased",
  ),
  reduceTransparency: definePreference("reduceTransparency", Type.Boolean(), false),
  codeBlockWordWrap: definePreference("codeBlockWordWrap", Type.Boolean(), false),
  chatWidth: definePreference("chatWidth", integer(CHAT_WIDTH.min, CHAT_WIDTH.max), 840),
} as const;

export function useSetting<T>(setting: Preference<T>): T {
  return useSyncExternalStore(setting.subscribe, setting.get, setting.get);
}

export interface Appearance {
  readonly theme: ShellTheme;
  readonly dark: boolean;
  readonly pointerCursors: boolean;
  readonly tintHue: number;
  readonly tintIntensity: number;
  readonly vscodeTheme: VscodeTheme | null;
  readonly uiFont: UiFont;
  readonly codeFont: CodeFont;
  readonly uiFontSize: number;
  readonly codeFontSize: number;
  readonly antialiased: boolean;
  readonly reduceTransparency: boolean;
  readonly codeBlockWordWrap: boolean;
  readonly chatWidth: number;
}

function readAppearance(system: {
  readonly dark: boolean;
  readonly reducesTransparency: boolean;
}): Appearance {
  const theme = preferences.theme.get();
  const dark = theme === "dark" || (theme === "system" && system.dark);

  return {
    theme,
    dark,
    pointerCursors: preferences.pointerCursors.get(),
    tintHue: preferences.tintHue.get(),
    tintIntensity: preferences.tintIntensity.get(),
    vscodeTheme: findTheme(
      dark ? "dark" : "light",
      preferences.themes.get(),
      preferences.importedThemes.get(),
    ),
    uiFont: preferences.uiFont.get(),
    codeFont: preferences.codeFont.get(),
    uiFontSize: preferences.uiFontSize.get(),
    codeFontSize: preferences.codeFontSize.get(),
    antialiased: preferences.fontSmoothing.get() === "antialiased",
    reduceTransparency: preferences.reduceTransparency.get() || system.reducesTransparency,
    codeBlockWordWrap: preferences.codeBlockWordWrap.get(),
    chatWidth: preferences.chatWidth.get(),
  };
}

const listeners = listenerSet();

let current: Appearance | undefined;

let unrendered: Appearance | undefined;

function watch(): Appearance {
  const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");

  const read = (): Appearance =>
    readAppearance({
      dark: colorScheme.matches,
      reducesTransparency: systemReducesTransparency(),
    });

  const refresh = (): void => {
    current = read();
    listeners.notify();
  };

  stored.subscribe(refresh);
  colorScheme.addEventListener("change", refresh);
  subscribeSystemTransparency(refresh);
  window.addEventListener("storage", (event) => {
    if (event.key !== APPEARANCE || event.newValue === null) return;
    const next: unknown = JSON.parse(event.newValue);

    if (Value.Check(StoredRecord, next)) stored.set(next);
  });

  return read();
}

/** What the window shows: the owner's appearance preferences resolved against the system's. */
export const appearance = {
  get: (): Appearance => (current ??= watch()),
  subscribe: listeners.subscribe,
};

const unrenderedAppearance = (): Appearance =>
  (unrendered ??= readAppearance({ dark: false, reducesTransparency: false }));

export function useAppearance(): Appearance {
  return useSyncExternalStore(appearance.subscribe, appearance.get, unrenderedAppearance);
}
