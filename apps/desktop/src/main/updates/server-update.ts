import type { ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { compareVersions } from "../../shared/versions.ts";
import type { ServerStatus } from "../server-process.ts";
import type { MayLose } from "../unsaved-files.ts";

export interface ServerUpdate {
  state(): ShellServerUpdate;
  found(running: Pick<ServerStatus, "version" | "build">, installedVersion: string): void;
  seen(build: string | undefined): void;
  /** `mayLose` is asked before unsaved text is lost, and the server stays when it says no. */
  restart(mayLose: MayLose): Promise<void>;
}

const CURRENT: ShellServerUpdate = { kind: "current" };

export function serverUpdate(ports: {
  readonly restart: (mayLose: MayLose) => Promise<boolean>;
  readonly changed: (update: ShellServerUpdate) => void;
}): ServerUpdate {
  let state = CURRENT;
  let old: string | undefined;

  const publish = (next: ShellServerUpdate): void => {
    if (next.kind === state.kind) return;
    state = next;
    ports.changed(next);
  };

  return {
    state: () => state,
    found({ version, build }, installedVersion) {
      if ((compareVersions(version ?? "", installedVersion) ?? 0) > 0) return;
      old = build;
      publish({ kind: "available" });
    },
    seen(build) {
      if (state.kind !== "available" || build === undefined || build === old) return;
      publish(CURRENT);
    },
    async restart(mayLose) {
      const before = state;

      publish({ kind: "restarting" });

      try {
        publish((await ports.restart(mayLose)) ? CURRENT : before);
      } catch (cause) {
        publish(before);

        throw cause;
      }
    },
  };
}
