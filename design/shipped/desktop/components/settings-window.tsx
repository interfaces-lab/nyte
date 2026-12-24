// Written by kit/boards.mjs from kit/scenes/settings-window.mjs.
import { SettingsWindow as SettingsWindowDrawn } from "../kit/out/scenes/settings-window.js";
import { SettingsWindowSearch as SettingsWindowSearchDrawn } from "../kit/out/scenes/settings-window-search.js";
import { SettingsWindowNoResults as SettingsWindowNoResultsDrawn } from "../kit/out/scenes/settings-window-no-results.js";
import { SettingsWindowLoading as SettingsWindowLoadingDrawn } from "../kit/out/scenes/settings-window-loading.js";
import { SettingsWindowInactive as SettingsWindowInactiveDrawn } from "../kit/out/scenes/settings-window-inactive.js";
import { SettingsWindowServerUpdate as SettingsWindowServerUpdateDrawn } from "../kit/out/scenes/settings-window-server-update.js";
import { SettingsWindowServerStarting as SettingsWindowServerStartingDrawn } from "../kit/out/scenes/settings-window-server-starting.js";
import { SettingsWindowServerRestarting as SettingsWindowServerRestartingDrawn } from "../kit/out/scenes/settings-window-server-restarting.js";
import { SettingsWindowServerStopped as SettingsWindowServerStoppedDrawn } from "../kit/out/scenes/settings-window-server-stopped.js";

export function SettingsWindow() {
  return <SettingsWindowDrawn />;
}

export function SettingsWindowSearch() {
  return <SettingsWindowSearchDrawn />;
}

export function SettingsWindowNoResults() {
  return <SettingsWindowNoResultsDrawn />;
}

export function SettingsWindowLoading() {
  return <SettingsWindowLoadingDrawn />;
}

export function SettingsWindowInactive() {
  return <SettingsWindowInactiveDrawn />;
}

export function SettingsWindowServerUpdate() {
  return <SettingsWindowServerUpdateDrawn />;
}

export function SettingsWindowServerStarting() {
  return <SettingsWindowServerStartingDrawn />;
}

export function SettingsWindowServerRestarting() {
  return <SettingsWindowServerRestartingDrawn />;
}

export function SettingsWindowServerStopped() {
  return <SettingsWindowServerStoppedDrawn />;
}
