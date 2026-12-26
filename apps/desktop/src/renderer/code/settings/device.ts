import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import { persisted } from "../../lib/persisted.ts";
import type { Persisted } from "../../lib/persisted.ts";
import { editorSettings } from "../../lib/editor-settings.ts";
import { preferences } from "../../theme/appearance-store.ts";
import { chatDocks } from "../chat-dock-state.ts";

export type DeviceSetting<T> = Persisted<T>;

export function useDeviceSetting<T>(setting: DeviceSetting<T>): T {
  return useSyncExternalStore(setting.subscribe, setting.get);
}

export const deviceSettings = {
  theme: preferences.theme,
  themes: preferences.themes,
  importedThemes: preferences.importedThemes,
  codeFont: preferences.codeFont,
  codeFontSize: preferences.codeFontSize,
  fileLineNumbers: editorSettings.lineNumbers,
  fileWordWrap: editorSettings.wordWrap,
  diffStyle: persisted(
    "nyte.desktop.code.diff-style.v1",
    Type.Union([Type.Literal("unified"), Type.Literal("split")]),
    "unified" as const,
  ),
  chatDocks,
};

export type DeviceSettings = typeof deviceSettings;
