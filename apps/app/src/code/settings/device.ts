import type { Static, TSchema } from "typebox";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { useSyncExternalStore } from "react";
import { listenerSet } from "../../lib/listeners.ts";
import type { Setting } from "../../preferences/index.ts";
import { CodeFontSchema } from "../../theme/fonts.ts";

/** What the window's host offers for the settings that belong to this Mac. */
export interface DeviceSource {
  read(): Promise<unknown>;
  write(key: string, value: unknown): Promise<unknown>;
  subscribe(listener: (record: unknown) => void): () => void;
  fonts(): Promise<unknown>;
}

/** A device setting: never missing, since the file falls back to its default. */
export interface DeviceSetting<T> extends Setting<T> {
  readonly key: string;
  readonly get: () => T;
}

/** Draws a device setting's value, following it as it changes. */
export function useDeviceSetting<T>(setting: DeviceSetting<T>): T {
  return useSyncExternalStore(setting.subscribe, setting.get);
}

/** The installed font families, split as the font pickers list them. */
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

const integer = (minimum: number, maximum: number) => Type.Integer({ minimum, maximum });

/** The settings a Code window keeps for this Mac, named as Nyte's preferences name them. */
export interface CodeSettings {
  readonly theme: DeviceSetting<"system" | "light" | "dark">;
  readonly codeFont: DeviceSetting<Static<typeof CodeFontSchema>>;
  readonly codeFontSize: DeviceSetting<number>;
  readonly fileLineNumbers: DeviceSetting<boolean>;
  readonly fileWordWrap: DeviceSetting<boolean>;
  readonly developerMode: DeviceSetting<boolean>;
  fonts(): Promise<LocalFonts>;
}

/** Reads the device file once, then follows it: a write from this window shows at once, one from anywhere else when the file changes. */
export async function openCodeSettings(source: DeviceSource): Promise<CodeSettings> {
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
