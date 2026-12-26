import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import type { ReactElement } from "react";
import type { ShellAppInfo } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { AboutDialog } from "./about-dialog.tsx";

/** About Nyte in a window that takes no other command of the app menu. */
export function MenuAbout(): ReactElement | null {
  const [info, setInfo] = useState<ShellAppInfo>();

  useMountEffect(() => {
    const bridge = getShellBridge();

    return bridge.onMenuCommand((command) => {
      if (command === "about") void bridge.getAppInfo().then(setInfo, () => undefined);
    });
  });

  return info === undefined ? null : <AboutDialog info={info} onClose={() => setInfo(undefined)} />;
}
