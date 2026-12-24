// Written by kit/boards.mjs from kit/scenes/settings-updates.mjs.
import { SettingsUpdateToast as SettingsUpdateToastDrawn } from "../kit/out/scenes/settings-update-toast.js";
import { SettingsUpdateToastFailed as SettingsUpdateToastFailedDrawn } from "../kit/out/scenes/settings-update-toast-failed.js";
import { SettingsServerToast as SettingsServerToastDrawn } from "../kit/out/scenes/settings-server-toast.js";
import { SettingsServerToastWeb as SettingsServerToastWebDrawn } from "../kit/out/scenes/settings-server-toast-web.js";
import { SettingsServerToastFailed as SettingsServerToastFailedDrawn } from "../kit/out/scenes/settings-server-toast-failed.js";
import { SettingsRestartToast as SettingsRestartToastDrawn } from "../kit/out/scenes/settings-restart-toast.js";
import { SettingsRestartToastBack as SettingsRestartToastBackDrawn } from "../kit/out/scenes/settings-restart-toast-back.js";
import { SettingsMoon as SettingsMoonDrawn } from "../kit/out/scenes/settings-moon.js";
import { SettingsMoonDark as SettingsMoonDarkDrawn } from "../kit/out/scenes/settings-moon-dark.js";
import { SettingsMoonDarkMode as SettingsMoonDarkModeDrawn } from "../kit/out/scenes/settings-moon-dark-mode.js";

export function SettingsUpdateToast() {
  return <SettingsUpdateToastDrawn />;
}

export function SettingsUpdateToastFailed() {
  return <SettingsUpdateToastFailedDrawn />;
}

export function SettingsServerToast() {
  return <SettingsServerToastDrawn />;
}

export function SettingsServerToastWeb() {
  return <SettingsServerToastWebDrawn />;
}

export function SettingsServerToastFailed() {
  return <SettingsServerToastFailedDrawn />;
}

export function SettingsRestartToast() {
  return <SettingsRestartToastDrawn />;
}

export function SettingsRestartToastBack() {
  return <SettingsRestartToastBackDrawn />;
}

export function SettingsMoon() {
  return <SettingsMoonDrawn />;
}

export function SettingsMoonDark() {
  return <SettingsMoonDarkDrawn />;
}

export function SettingsMoonDarkMode() {
  return <SettingsMoonDarkModeDrawn />;
}
