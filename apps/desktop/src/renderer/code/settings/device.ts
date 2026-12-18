import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import { persisted } from "../../lib/persisted.ts";
import type { Persisted } from "../../lib/persisted.ts";
import { preferences } from "../../theme/appearance-store.ts";
import { chatDocks } from "../chat-dock-state.ts";

export type DeviceSetting<T> = Persisted<T>;

export function useDeviceSetting<T>(setting: DeviceSetting<T>): T {
  return useSyncExternalStore(setting.subscribe, setting.get);
}

/**
 * What Nyte Code keeps on this computer. Its look is the desktop's own appearance, so a theme or a code font
 * picked in either window shows in both; the editor's switches and the docked chat are Code's alone.
 */
export const deviceSettings = {
  theme: preferences.theme,
  themes: preferences.themes,
  importedThemes: preferences.importedThemes,
  codeFont: preferences.codeFont,
  codeFontSize: preferences.codeFontSize,
  fileLineNumbers: persisted("nyte.desktop.code.line-numbers.v1", Type.Boolean(), true),
  fileWordWrap: persisted("nyte.desktop.code.word-wrap.v1", Type.Boolean(), true),
  developerMode: persisted("nyte.desktop.code.developer-mode.v1", Type.Boolean(), false),
  /** Each folder's docked chat: whether it shows, its width and the chat it shows. */
  chatDocks,
};

export type DeviceSettings = typeof deviceSettings;
