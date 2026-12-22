import type { AppStateStatus } from "react-native";
import type { NetworkPath } from "../../modules/nyte-network/src/nyte-network.ts";
import type { RecoveryReason } from "./recovery-log.ts";

export interface ResumeOptions {
  readonly backgrounded: boolean;
  readonly wakeNode: (awayMs: number) => Promise<void>;
  readonly began?: (reason: RecoveryReason, awayMs: number) => void;
  readonly resume: () => void;
  readonly wake: () => void;
  readonly usesNode?: () => boolean;
  readonly nodeWakeBudgetMs?: number;
}

export interface Resume {
  readonly foreground: () => boolean;
  appState(state: AppStateStatus): void;
  path(path: NetworkPath): void;
}

export function createResume(options: ResumeOptions): Resume {
  let { backgrounded } = options;
  let last: NetworkPath | undefined;
  let leftAt = Date.now();
  let recovering: Promise<void> | undefined;
  let pending: number | undefined;

  const run = (awayMs: number): Promise<void> => {
    if (options.usesNode !== undefined && !options.usesNode()) {
      recovering = undefined;
      pending = undefined;
      options.wake();
      return Promise.resolve();
    }

    const budget =
      options.nodeWakeBudgetMs === undefined
        ? undefined
        : setTimeout(() => {
            if (!backgrounded) options.wake();
          }, options.nodeWakeBudgetMs);

    return options
      .wakeNode(awayMs)
      .catch(() => undefined)
      .then(() => {
        clearTimeout(budget);
        if (pending !== undefined) {
          const next = pending;
          pending = undefined;
          return run(next);
        }
        recovering = undefined;
        options.wake();
      });
  };

  const recover = (reason: RecoveryReason, awayMs: number): void => {
    options.began?.(reason, awayMs);
    if (recovering !== undefined) {
      pending = Math.max(pending ?? 0, awayMs);
      return;
    }
    if (options.usesNode !== undefined && !options.usesNode()) {
      options.wake();
      return;
    }
    recovering = run(awayMs);
  };

  return {
    foreground: () => !backgrounded,
    appState(state) {
      if (state === "background") {
        if (!backgrounded) leftAt = Date.now();
        backgrounded = true;
      } else if (state === "active" && backgrounded) {
        backgrounded = false;
        recover("foreground", Date.now() - leftAt);
        options.resume();
      }
    },
    path(next) {
      const before = last;
      last = next;
      if (
        before !== undefined &&
        next.satisfied &&
        (!before.satisfied || before.interfaces !== next.interfaces)
      ) {
        recover("path", 0);
      }
    },
  };
}
