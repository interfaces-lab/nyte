import { existsSync } from "node:fs";
import type { ServerActivity, UpdateState } from "../../shared/update-state.ts";
import type { MessageBoxOptions } from "electron";
import type { AppUpdater } from "electron-updater";
import { runningWork } from "../../shared/update-activity.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { compareVersions } from "../../shared/versions.ts";

export const FIRST_VERSION = "0.4.0-0";

export type UpdateLogDetails = Readonly<Record<string, boolean | number | string>>;

interface UpdateDependencies {
  updater: Pick<AppUpdater, "checkForUpdates" | "downloadUpdate">;
  currentVersion: string;
  activity: () => Promise<ServerActivity>;
  /** Resolves once the next quit can install the downloaded update. */
  prepare: () => Promise<void>;
  /** Quits, installs and opens Nyte again. Returns false when Nyte stays open or the owner quits it. */
  restart: () => boolean | Promise<boolean>;
  publish: (state: UpdateState) => void;
  message: (options: MessageBoxOptions) => Promise<{ readonly response: number }>;
  log: (event: string, details?: UpdateLogDetails) => void;
  exists?: (path: string) => boolean;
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
  prepare,
  restart,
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
  let preparing: Promise<void> | undefined;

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
      preparing = undefined;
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

  const prepared = (): Promise<void> => (preparing ??= prepare());

  const install = async (leave: (version: string) => boolean | Promise<boolean>): Promise<void> => {
    const ready = state;

    if (ready.kind !== "ready") return;
    const { version } = ready;

    if (!downloaded()) {
      forgetDownload(version);

      return;
    }
    set({ kind: "installing", version });
    log("install-requested", { fromVersion: currentVersion, targetVersion: version });

    try {
      await prepared();
      if (state.kind === "installing" && !(await leave(version))) callOff();
    } catch (cause) {
      const detail = firstLine(cause);

      log("install-failed", { targetVersion: version, message: detail });
      preparing = undefined;
      set({ kind: "failed", version, message: detail });
    }
  };

  const callOff = (): void => {
    if (state.kind === "installing") set({ kind: "ready", version: state.version });
  };

  const forgetDownload = (version: string): void => {
    log("update-archive-missing", { targetVersion: version });
    archives = [];
    set({ kind: "idle" });
  };

  const offerRestart = async (version: string): Promise<void> => {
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

    if (response === 0) await install(restart);
  };

  return {
    state: () => state,
    checkedAt: () => checkedAt,
    reset: (): void => set({ kind: "idle" }),
    install,
    prepared,
    downloaded: (): boolean => state.kind === "ready" && downloaded(),
    callOff,
    relaunch: async (): Promise<void> => {
      if (state.kind === "ready" && !downloaded()) {
        forgetDownload(state.version);
        await find();
      } else {
        await install(restart);
      }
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
          return offerRestart(outcome.version);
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

export function firstLine(cause: unknown): string {
  return (errorMessage(cause).split("\n", 1)[0] ?? "").replaceAll(URL_PATTERN, withoutSecrets);
}
