import type { Static, TSchema } from "typebox";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { useSyncExternalStore } from "react";
import { listenerSet } from "../../lib/listeners.ts";
import type { Setting } from "../../preferences/index.ts";
import { CodeFontSchema } from "../../theme/fonts.ts";
import { ThemeChoicesSchema, VscodeThemeSchema } from "../../theme/vscode-theme.ts";
import type { ThemeChoices, VscodeTheme } from "../../theme/vscode-theme.ts";

export interface DeviceSource {
  read(): Promise<unknown>;
  write(key: string, value: unknown): Promise<unknown>;
  subscribe(listener: (record: unknown) => void): () => void;
  fonts(): Promise<unknown>;
}

export interface DeviceSetting<T> extends Setting<T> {
  readonly key: string;
  readonly get: () => T;
}

export function useDeviceSetting<T>(setting: DeviceSetting<T>): T {
  return useSyncExternalStore(setting.subscribe, setting.get);
}

export interface LocalFonts {
  readonly sans: readonly string[];
  readonly monospace: readonly string[];
}

const RecordType = Type.Record(Type.String(), Type.Unknown());

const FontsType = Type.Object({
  sans: Type.Array(Type.String()),
  monospace: Type.Array(Type.String()),
});

const NO_FONTS: LocalFonts = { sans: [], monospace: [] };

export const PIERRE_THEMES: ThemeChoices = {
  light: { source: "built-in", name: "Pierre Light" },
  dark: { source: "built-in", name: "Pierre Dark" },
};

const integer = (minimum: number, maximum: number) => Type.Integer({ minimum, maximum });

export interface DeviceSettings {
  readonly theme: DeviceSetting<"system" | "light" | "dark">;
  readonly themes: DeviceSetting<ThemeChoices>;
  readonly importedThemes: DeviceSetting<VscodeTheme[]>;
  readonly codeFont: DeviceSetting<Static<typeof CodeFontSchema>>;
  readonly codeFontSize: DeviceSetting<number>;
  readonly fileLineNumbers: DeviceSetting<boolean>;
  readonly fileWordWrap: DeviceSetting<boolean>;
  readonly developerMode: DeviceSetting<boolean>;
  fonts(): Promise<LocalFonts>;
}

export async function openDeviceSettings(source: DeviceSource): Promise<DeviceSettings> {
  const first = await source.read();
  let record: Readonly<Record<string, unknown>> = Value.Check(RecordType, first) ? first : {};
  const listeners = listenerSet();

  source.subscribe((next) => {
    if (!Value.Check(RecordType, next)) return;
    record = next;
    listeners.notify();
  });

  const setting = <S extends TSchema>(
    key: string,
    schema: S,
    fallback: Static<S>,
  ): DeviceSetting<Static<S>> => {
    let held = fallback;

    return {
      key,
      get: () => {
        const stored = record[key];
        const next = Value.Check(schema, stored) ? stored : fallback;

        if (JSON.stringify(next) !== JSON.stringify(held)) held = next;

        return held;
      },
      set: (value) => {
        record = { ...record, [key]: value };
        listeners.notify();
        void source.write(key, value);
      },
      subscribe: (listener) => listeners.subscribe(listener),
    };
  };

  return {
    theme: setting("theme", Type.Enum(["system", "light", "dark"]), "system"),
    themes: setting("themes", ThemeChoicesSchema, PIERRE_THEMES),
    importedThemes: setting("importedThemes", Type.Array(VscodeThemeSchema), []),
    codeFont: setting("codeFont", CodeFontSchema, "system"),
    codeFontSize: setting("codeFontSize", integer(11, 15), 12),
    fileLineNumbers: setting("fileLineNumbers", Type.Boolean(), true),
    fileWordWrap: setting("fileWordWrap", Type.Boolean(), true),
    developerMode: setting("developerMode", Type.Boolean(), false),
    fonts: async () => {
      const fonts = await source.fonts();

      return Value.Check(FontsType, fonts) ? fonts : NO_FONTS;
    },
  };
}
