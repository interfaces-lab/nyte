import type { AppStateStatus } from "react-native";
import type { NetworkPath } from "../../modules/nyte-network/src/nyte-network.ts";

/** What {@link createResume} starts from and wakes. */
export interface ResumeOptions {
  /** Whether the app launched in the background. */
  readonly backgrounded: boolean;
  /** Brings the route to hosts back, such as `tailnet.wake()`. */
  readonly wakeNode: () => Promise<void>;
  /**
   * Tells the host connections the app is back from the background, the moment it is, so a socket
   * the suspension killed is replaced instead of waited out. It runs once the node's wake has
   * begun, so a dial it starts waits for the node.
   */
  readonly resume: () => void;
  /** Wakes the host connections, once the node is back. */
  readonly wake: () => void;
  /**
   * Whether the active route uses the embedded node; when false, `wake` runs immediately without
   * waiting on `wakeNode`.
   */
  readonly usesNode?: () => boolean;
  /**
   * Maximum milliseconds to wait on `wakeNode` before waking connections anyway, so a slow STUN
   * probe cannot stall recovery for tens of seconds.
   */
  readonly nodeWakeBudgetMs?: number;
}

/**
 * When host connections recover. A return from the background resumes them at once, and it, the
 * phone coming back online, or a move to other interfaces wakes the node and then the
 * connections, once; a trigger while that runs queues one follow-up pass so a path change mid-wake
 * is never dropped. A sheet, Face ID or Control Center over the app, or a repeated path, does
 * nothing.
 */
export interface Resume {
  /** Whether the app is in front: anything but the background. */
  readonly foreground: () => boolean;
  /** Tells it the app moved to `state`, as AppState reports it. */
  appState(state: AppStateStatus): void;
  /** Tells it the phone's network path, as NyteNetwork reports it. */
  path(path: NetworkPath): void;
}

export function createResume(options: ResumeOptions): Resume {
  let { backgrounded } = options;
  let last: NetworkPath | undefined;
  let recovering: Promise<void> | undefined;
  let pending = false;

  const run = (): Promise<void> => {
    if (options.usesNode !== undefined && !options.usesNode()) {
      recovering = undefined;
      pending = false;
      options.wake();
      return Promise.resolve();
    }

    let budget: ReturnType<typeof setTimeout> | undefined;
    if (options.nodeWakeBudgetMs !== undefined) {
      budget = setTimeout(() => {
        budget = undefined;
        if (!backgrounded) options.wake();
      }, options.nodeWakeBudgetMs);
    }

    return options
      .wakeNode()
      .catch(() => undefined)
      .then(() => {
        if (budget !== undefined) {
          clearTimeout(budget);
          budget = undefined;
        }
        if (pending) {
          pending = false;
          return run();
        }
        recovering = undefined;
        options.wake();
      });
  };

  const recover = (): void => {
    if (recovering !== undefined) {
      pending = true;
      return;
    }
    if (options.usesNode !== undefined && !options.usesNode()) {
      options.wake();
      return;
    }
    recovering = run();
  };

  return {
    foreground: () => !backgrounded,
    appState(state) {
      if (state === "background") {
        backgrounded = true;
      } else if (state === "active" && backgrounded) {
        backgrounded = false;
        recover();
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
        recover();
      }
    },
  };
}
