import { useEffect } from "react";
import type { ShellMenuState } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "./shell-bridge.ts";

/** Tells the menu bar what its commands can do in this window now. */
export function useMenuState(state: ShellMenuState): void {
  const reported = JSON.stringify(state);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- The menu bar is an OS surface outside React.
  useEffect(() => getShellBridge().setMenuState(JSON.parse(reported)), [reported]);
}
