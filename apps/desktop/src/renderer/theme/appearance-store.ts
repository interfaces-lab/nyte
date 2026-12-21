import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import type { ShellTheme } from "../../shared/bridge-contract.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { persisted } from "../lib/persisted.ts";
import type { Persisted } from "../lib/persisted.ts";
import { editorSettings } from "../editor/editor-settings.ts";
import { subscribeSystemTransparency, systemReducesTransparency } from "./appearance.ts";
import { formatHex, rgbToOklch, toGamut } from "./color.ts";
import { CodeFontSchema, UiFontSchema } from "./fonts.ts";
import type { CodeFont, UiFont } from "./fonts.ts";
import { NYTE_INPUTS, tintBase } from "./generate-theme.ts";
import type { ThemeInputs, ThemeMode, Tint } from "./generate-theme.ts";
import { RETIRED_PRESET_IDS } from "./theme-presets.ts";
import type { ThemePresetId } from "./theme-presets.ts";
import { ThemeChoicesSchema, VscodeThemeSchema, findTheme } from "./vscode-theme.ts";
import type { VscodeTheme } from "./vscode-theme.ts";

const APPEARANCE = "nyte:appearance:v1";

const StoredRecord = Type.Record(Type.String(), Type.Unknown());

const NOTHING_STORED: Static<typeof StoredRecord> = {};

const stored = persisted(APPEARANCE, StoredRecord, NOTHING_STORED);

function definePreference<S extends TSchema>(
  field: string,
  schema: S,
  fallback: Static<S>,
): Persisted<Static<S>> {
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

const PRESETS = [
  "linear",
  "vercel",
  "nyte",
  "claude",
  "vesper",
  "custom",
] as const satisfies readonly (ThemePresetId | "custom")[];

const HexSchema = Type.String({ pattern: "^#[0-9a-f]{6}$" });

const ModeThemeSchema = Type.Object({
  preset: Type.Enum(PRESETS),
  base: HexSchema,
  accent: Type.Union([HexSchema, Type.Literal("system")]),
  contrast: integer(0, 100),
});

const PaletteSchema = Type.Object({ light: ModeThemeSchema, dark: ModeThemeSchema });

/**
 * One mode's theme as the owner chose it. `preset` is the preset it came from, or `"custom"` once
 * edited. `base`, `accent` and `contrast` are what the theme is generated from, and `accent` is
 * `"system"` to follow the Mac's accent colour.
 */
export type ModeTheme = Static<typeof ModeThemeSchema>;

/** The owner's theme for each mode. */
export type Palette = Static<typeof PaletteSchema>;

const TintSchema = Type.Object({ hue: integer(0, 359), strength: integer(0, 100) });

/** Nyte's own theme in both modes, and the palette when nothing is stored. */
export const NYTE_PALETTE: Palette = {
  light: { preset: "nyte", ...NYTE_INPUTS.light },
  dark: { preset: "nyte", ...NYTE_INPUTS.dark },
};

const TINT_CHROMA = 0.03;

const TINT_LIGHTNESS: Readonly<Record<ThemeMode, number>> = { light: 0.975, dark: 0.2221 };

/**
 * Builds a palette from the stored Hue and Intensity slider values that older settings carry. The
 * hue tints the base in both modes, as strongly as the intensity asks, up to the most a base may
 * carry. Missing values or zero intensity give {@link NYTE_PALETTE}.
 */
export function paletteFromTint(hue: unknown, intensity: unknown): Palette {
  if (typeof intensity !== "number" || !(intensity > 0) || typeof hue !== "number") {
    return NYTE_PALETTE;
  }
  const pure = rgbToOklch(fullHue(hue));
  const base = (mode: ThemeMode): string =>
    formatHex(
      toGamut({
        l: TINT_LIGHTNESS[mode],
        c: (TINT_CHROMA * Math.min(intensity, 100)) / 100,
        h: pure.h,
      }),
    );

  return {
    light: { ...NYTE_PALETTE.light, preset: "custom", base: base("light") },
    dark: { ...NYTE_PALETTE.dark, preset: "custom", base: base("dark") },
  };
}

function fullHue(hue: number): readonly [number, number, number] {
  const channel = (offset: number): number => {
    const k = (offset + hue / 30) % 12;

    return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };

  return [channel(0), channel(8), channel(4)];
}

function withoutRetiredPresets(palette: unknown): unknown {
  if (typeof palette !== "object" || palette === null) return palette;
  const modes: Record<string, unknown> = { ...palette };

  for (const mode of ["light", "dark"]) {
    const theme = modes[mode];

    if (
      typeof theme === "object" &&
      theme !== null &&
      "preset" in theme &&
      typeof theme.preset === "string" &&
      RETIRED_PRESET_IDS.includes(theme.preset)
    ) {
      modes[mode] = { ...theme, preset: "custom" };
    }
  }

  return modes;
}

function definePalette(): Persisted<Palette> {
  let read: { readonly from: unknown; readonly value: Palette } = {
    from: undefined,
    value: NYTE_PALETTE,
  };

  return {
    get: () => {
      const from = stored.get();

      if (read.from !== from) {
        const kept = withoutRetiredPresets(from["palette"]);

        read = {
          from,
          value: Value.Check(PaletteSchema, kept)
            ? kept
            : paletteFromTint(from["tintHue"], from["tintIntensity"]),
        };
      }

      return read.value;
    },
    set: (value) => {
      const { tintHue: _hue, tintIntensity: _intensity, ...rest } = stored.get();

      stored.set({ ...rest, palette: value });
    },
    subscribe: stored.subscribe,
  };
}

/** The accent colour macOS last reported, kept so the next window paints with it straight away. */
export const systemAccent = persisted("nyte:system-accent:v1", HexSchema, null);

/**
 * The appearance settings the owner chose on this Mac. `tint` lays a hue over whichever theme is
 * picked, and `glass` is how see-through the window's surfaces are, 0 to 100. Nothing shows or
 * follows `pointerCursors`, `fontSmoothing`, `reduceTransparency` or `codeBlockWordWrap`. The
 * cursor and font smoothing follow macOS, `glass` replaced `reduceTransparency`, and word wrap is
 * the editor's setting. They stay for renderers that read them.
 */
export const preferences = {
  theme: definePreference("theme", Type.Enum(["system", "light", "dark"]), "system"),
  pointerCursors: definePreference("pointerCursors", Type.Boolean(), false),
  palette: definePalette(),
  tint: definePreference("tint", TintSchema, { hue: 250, strength: 0 }),
  glass: definePreference("glass", integer(0, 100), 100),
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

/** What the window shows, with the owner's settings resolved against the system's. */
export interface Appearance {
  readonly theme: ShellTheme;
  readonly dark: boolean;
  readonly pointerCursors: boolean;
  /** The active mode's theme inputs, with a `"system"` accent resolved. */
  readonly themeInputs: ThemeInputs;
  readonly vscodeTheme: VscodeTheme | null;
  readonly uiFont: UiFont;
  readonly codeFont: CodeFont;
  readonly uiFontSize: number;
  readonly codeFontSize: number;
  readonly antialiased: boolean;
  /** How opaque translucent surfaces are, 0 to 1. 1 when macOS reduces transparency. */
  readonly reduceTransparency: number;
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
    pointerCursors: false,
    themeInputs: resolveInputs(
      preferences.palette.get()[dark ? "dark" : "light"],
      systemAccent.get(),
      preferences.tint.get(),
    ),
    vscodeTheme: findTheme(
      dark ? "dark" : "light",
      preferences.themes.get(),
      preferences.importedThemes.get(),
    ),
    uiFont: preferences.uiFont.get(),
    codeFont: preferences.codeFont.get(),
    uiFontSize: preferences.uiFontSize.get(),
    codeFontSize: preferences.codeFontSize.get(),
    antialiased: true,
    reduceTransparency: system.reducesTransparency ? 1 : 1 - preferences.glass.get() / 100,
    codeBlockWordWrap: editorSettings.wordWrap.get(),
    chatWidth: preferences.chatWidth.get(),
  };
}

/**
 * Turns a mode's stored theme into inputs the generator takes. A `"system"` accent becomes
 * `system`, the accent macOS reports, or Nyte's own accent when that is `null`, and the base takes
 * `tint`.
 */
export function resolveInputs(theme: ModeTheme, system: string | null, tint: Tint): ThemeInputs {
  return {
    base: tintBase(theme.base, tint),
    accent: theme.accent === "system" ? (system ?? NYTE_INPUTS.light.accent) : theme.accent,
    contrast: theme.contrast,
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
  editorSettings.wordWrap.subscribe(refresh);
  systemAccent.subscribe(refresh);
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

/** Returns {@link appearance} and re-renders when it changes. */
export function useAppearance(): Appearance {
  return useSyncExternalStore(appearance.subscribe, appearance.get, unrenderedAppearance);
}
