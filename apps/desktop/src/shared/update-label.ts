import type { UpdateState } from "./update-state.ts";

/**
 * The label of the menu item that checks for updates. A build `pnpm install:desktop` staged makes
 * it Restart to Update, whatever the feed's state.
 */
export function updateLabel(state: UpdateState, staged: boolean): string {
  if (staged) return "Restart to Update…";

  switch (state.kind) {
    case "idle":
    case "current":
    case "unreachable":
      return "Check for Updates…";
    case "checking":
      return "Checking for Updates…";
    case "downloading":
      return "Downloading Update…";
    case "ready":
      return "Restart to Update…";
    case "installing":
      return "Restarting…";
    case "failed":
      return "Update Available…";
    default: {
      const _exhaustive: never = state;

      return _exhaustive;
    }
  }
}
