import type { HostsBridge, ShellHost } from "../../shared/hosts-contract.ts";
import { getShellBridge } from "./shell-bridge.ts";
import { useShellValue } from "./shell-value.ts";

declare global {
  interface Window {
    nyteHosts?: HostsBridge;
  }
}

/** The app's bridge to other hosts. A page in a browser has none. */
export function hostsBridge(): HostsBridge | undefined {
  return typeof window === "undefined" ? undefined : window.nyteHosts;
}

/** The other machine whose server this window shows, or null on this one. */
export function shownHost(): ShellHost | null {
  return hostsBridge()?.current ?? null;
}

const NONE: readonly ShellHost[] = [];

export function useHosts(): readonly ShellHost[] {
  return (
    useShellValue<readonly ShellHost[]>(
      () => hostsBridge()?.list() ?? Promise.resolve(NONE),
      (listener) => hostsBridge()?.onChange(listener) ?? (() => undefined),
    ) ?? NONE
  );
}

export function thisComputer(): string {
  const { platform } = getShellBridge();

  return platform === "darwin" ? "This Mac" : platform === "win32" ? "This PC" : "This Computer";
}
