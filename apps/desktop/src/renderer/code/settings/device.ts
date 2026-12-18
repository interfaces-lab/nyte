import { useSyncExternalStore } from "react";
import type { Persisted } from "../../lib/persisted.ts";
import { editorSettings } from "../../editor/editor-settings.ts";
import { preferences } from "../../theme/appearance-store.ts";
import { chatDocks } from "../chat-dock-state.ts";

export type DeviceSetting<T> = Persisted<T>;

export function useDeviceSetting<T>(setting: DeviceSetting<T>): T {
  return useSyncExternalStore(setting.subscribe, setting.get);
}

/**
 * What Nyte Code keeps on this computer. Its look is the desktop's own appearance, and its editor's
 * switches are the ones the Editor tab in Nyte reads too, so a change in Settings shows in both.
 * The docked chat is Nyte Code's own.
 */
export const deviceSettings = {
  theme: preferences.theme,
  themes: preferences.themes,
  importedThemes: preferences.importedThemes,
  codeFont: preferences.codeFont,
  codeFontSize: preferences.codeFontSize,
  fileLineNumbers: editorSettings.lineNumbers,
  fileWordWrap: editorSettings.wordWrap,
  /** Each folder's docked chat: whether it shows, its width and the chat it shows. */
  chatDocks,
};

export type DeviceSettings = typeof deviceSettings;
