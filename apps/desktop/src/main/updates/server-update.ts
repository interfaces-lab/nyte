import type { ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { compareVersions } from "../../shared/versions.ts";
import type { ServerStatus } from "../server-process.ts";

export interface ServerUpdate {
  state(): ShellServerUpdate;
  found(running: Pick<ServerStatus, "version" | "build">, installedVersion: string): void;
  seen(build: string | undefined): void;
  restart(): Promise<void>;
}

const CURRENT: ShellServerUpdate = { kind: "current" };

export function serverUpdate(ports: {
  readonly restart: () => Promise<void>;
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
    async restart() {
      const before = state;

      publish({ kind: "restarting" });

      try {
        await ports.restart();
        publish(CURRENT);
      } catch (cause) {
        publish(before);

        throw cause;
      }
    },
  };
}
