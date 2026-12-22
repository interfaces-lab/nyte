import { useSyncExternalStore } from "react";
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
  chatDocks,
};

export type DeviceSettings = typeof deviceSettings;
