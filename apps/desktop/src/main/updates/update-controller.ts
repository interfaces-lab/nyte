import { existsSync } from "node:fs";
import type { ServerActivity, UpdateState } from "../../shared/update-state.ts";
import type { MessageBoxOptions } from "electron";
import type { AppUpdater } from "electron-updater";
import { runningWork } from "../../shared/update-activity.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { compareVersions } from "../../shared/versions.ts";

const RELAUNCH_CLEANUP_TIMEOUT_MS = 10_000;

/**
 * The oldest version of this app, nightlies included. The old app shares its bundle ID, its feeds
 * and its GitHub releases, up to 0.3.4-nightly; a build older than this is the old app, never an update.
 */
export const FIRST_VERSION = "0.4.0-0";

export type UpdateLogDetails = Readonly<Record<string, boolean | number | string>>;

interface UpdateDependencies {
  updater: Pick<AppUpdater, "checkForUpdates" | "downloadUpdate" | "quitAndInstall">;
  currentVersion: string;
  activity: () => Promise<ServerActivity>;
  confirmQuit: () => boolean;
  beforeInstall: () => Promise<void>;
  cleanupTimeoutMs?: number;
  publish: (state: UpdateState) => void;
  message: (options: MessageBoxOptions) => Promise<{ readonly response: number }>;
  log: (event: string, details?: UpdateLogDetails) => void;
  /** Whether a downloaded file is still where the download left it; the file system's answer by default. */
  exists?: (path: string) => boolean;
  /** The time a check finishes at; the clock's by default. */
  now?: () => Date;
}

type Outcome =
  | { readonly kind: "current" }
  | { readonly kind: "ready"; readonly version: string }
  | { readonly kind: "failed"; readonly title: string; readonly detail: string };

export function createUpdateController({
  updater,
  currentVersion,
  activity,
  confirmQuit,
  beforeInstall,
  cleanupTimeoutMs = RELAUNCH_CLEANUP_TIMEOUT_MS,
  publish,
  message,
  log,
  exists = existsSync,
  now = () => new Date(),
}: UpdateDependencies) {
  let state: UpdateState = { kind: "idle" };
  let checkedAt: string | undefined;
  let pending: Promise<Outcome> | undefined;
  let archives: readonly string[] = [];

  const set = (next: UpdateState): void => {
    state = next;
    publish(next);
  };

  const downloaded = (): boolean => archives.every((archive) => exists(archive));

  const run = async (): Promise<Outcome> => {
    if (state.kind === "installing") return { kind: "ready", version: state.version };
    const ready = state.kind === "ready" ? state.version : undefined;
    const stay = (): Outcome =>
      ready === undefined ? { kind: "current" } : { kind: "ready", version: ready };
    let version: string;

    if (ready === undefined) set({ kind: "checking" });

    try {
      log("check-started");
      const result = await updater.checkForUpdates();

      checkedAt = now().toISOString();
      if (ready !== undefined) publish(state);

      if (result?.isUpdateAvailable !== true) {
        log("update-not-available");
        if (ready === undefined) set({ kind: "current" });

        return stay();
      }

      version = result.updateInfo.version;

      if ((compareVersions(version, FIRST_VERSION) ?? -1) < 0) {
        log("update-refused", { targetVersion: version });
        if (ready === undefined) set({ kind: "current" });

        return stay();
      }
      if (ready !== undefined && (compareVersions(version, ready) ?? 0) <= 0) return stay();
    } catch (cause) {
      const detail = firstLine(cause);

      if (ready !== undefined) {
        log("check-failed", { message: detail });

        return stay();
      }
      set({ kind: "unreachable", message: detail });

      return { kind: "failed", title: "Couldn't check for updates", detail };
    }

    log("update-available", { targetVersion: version });
    set({ kind: "downloading", version, percent: 0 });

    try {
      archives = await updater.downloadUpdate();
    } catch (cause) {
      const detail = firstLine(cause);
      set({ kind: "failed", version, message: detail });

      return { kind: "failed", title: `Couldn't download Nyte ${version}`, detail };
    }

    log("update-downloaded", { targetVersion: version });
    set({ kind: "ready", version });

    return { kind: "ready", version };
  };

  const find = (): Promise<Outcome> =>
    (pending ??= run().finally(() => {
      pending = undefined;
    }));

  const install = (version: string, quitting: boolean): boolean => {
    try {
      updater.quitAndInstall(quitting, !quitting);

      return true;
    } catch (cause) {
      const detail = firstLine(cause);

      log("install-failed", { targetVersion: version, message: detail });
      archives = [];
      set({ kind: "failed", version, message: detail });

      return false;
    }
  };

  const forgetDownload = (version: string): void => {
    log("update-archive-missing", { targetVersion: version });
    archives = [];
    set({ kind: "idle" });
  };

  const restart = async (version: string): Promise<void> => {
    const current = await activity();
    const running = runningWork(current);

    const { response } = await message({
      type: "info",
      message: `Nyte ${version} is ready to install`,
      detail: running === undefined ? undefined : `Nyte restarts without stopping ${running}.`,
      buttons: ["Restart to Update", "Later"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });

    if (response !== 0 || state.kind !== "ready" || !confirmQuit()) return;
    set({ kind: "installing", version });
    log("relaunch-requested", { fromVersion: currentVersion, targetVersion: version });
    let timeout: NodeJS.Timeout | undefined;

    const cleanup = await Promise.race<{ event: string; details: UpdateLogDetails }>([
      beforeInstall().then(
        () => ({ event: "relaunch-cleanup-completed", details: {} }),
        (cause: unknown) => ({
          event: "relaunch-cleanup-failed",
          details: { message: firstLine(cause) },
        }),
      ),
      new Promise((resolve) => {
        timeout = setTimeout(
          () => resolve({ event: "relaunch-cleanup-timed-out", details: {} }),
          cleanupTimeoutMs,
        );
      }),
    ]);

    clearTimeout(timeout);
    log(cleanup.event, cleanup.details);
    install(version, false);
  };

  return {
    state: () => state,
    checkedAt: () => checkedAt,
    reset: (): void => set({ kind: "idle" }),
    installOnQuit: (): boolean => {
      if (state.kind !== "ready") return false;
      const version = state.version;

      if (!downloaded()) {
        forgetDownload(version);

        return false;
      }
      set({ kind: "installing", version });
      log("quit-install-requested", { fromVersion: currentVersion, targetVersion: version });

      return install(version, true);
    },
    postpone: (): void => {
      if (state.kind === "installing") set({ kind: "ready", version: state.version });
    },
    check: async (): Promise<void> => {
      await find();
    },
    click: async (): Promise<void> => {
      if (state.kind === "installing") return;
      if (state.kind === "ready" && !downloaded()) forgetDownload(state.version);
      const outcome: Outcome =
        state.kind === "ready" && pending === undefined
          ? { kind: "ready", version: state.version }
          : await find();

      switch (outcome.kind) {
        case "current":
          await message({
            type: "info",
            message: `Nyte ${currentVersion} is up to date`,
            buttons: ["OK"],
          });

          return;
        case "failed":
          await message({
            type: "error",
            message: outcome.title,
            detail: outcome.detail,
            buttons: ["OK"],
          });

          return;
        case "ready":
          return restart(outcome.version);
      }
    },
    progress: (percent: number): void => {
      if (state.kind === "downloading") set({ ...state, percent });
    },
  };
}

const URL_PATTERN = /\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/giu;

function withoutSecrets(url: string): string {
  const parsed = URL.parse(url);

  return parsed === null ? url : `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
}

/**
 * An update error's first line, for `updates.log` and the windows, with each URL in it cut to its
 * origin and path: a feed's URL can carry a password or a token.
 */
export function firstLine(cause: unknown): string {
  return (errorMessage(cause).split("\n", 1)[0] ?? "").replaceAll(URL_PATTERN, withoutSecrets);
}
