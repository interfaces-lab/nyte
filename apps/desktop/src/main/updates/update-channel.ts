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

export function localFeedUrl(port: string | undefined): string | undefined {
  if (port === undefined || !/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65_535) {
    return undefined;
  }

  return `http://127.0.0.1:${port}`;
}
