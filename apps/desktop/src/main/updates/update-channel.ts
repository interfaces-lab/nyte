import type { AppUpdater } from "electron-updater";
import type { UpdateChannel } from "../../shared/update-state.ts";

export function followChannel(
  updater: Pick<AppUpdater, "channel" | "allowPrerelease" | "allowDowngrade">,
  channel: UpdateChannel,
): void {
  updater.channel = channel === "nightly" ? "nightly" : "latest";
  updater.allowPrerelease = channel === "nightly";
  updater.allowDowngrade = false;
}
