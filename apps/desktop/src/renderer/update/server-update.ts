import { toast } from "@nyte-ai/ui/toast";
import type { ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useShellValue } from "../lib/shell-value.ts";

export const SERVER_TOO_OLD_TOAST = "server-too-old";

export function useServerUpdate(): ShellServerUpdate | undefined {
  const bridge = getShellBridge();

  return useShellValue(
    () => bridge.getServerUpdate(),
    (listener) => bridge.onServerUpdateChange(listener),
  );
}

export function offerServerUpdate(): void {
  const bridge = getShellBridge();
  const update = (): void => {
    bridge
      .restartServer()
      .catch((cause: unknown) =>
        toast.add({ type: "error", title: `Couldn't update the server: ${errorMessage(cause)}` }),
      );
  };

  toast.add({
    id: SERVER_TOO_OLD_TOAST,
    type: "warning",
    title: "The Nyte server needs an update",
    description: "The one that's running can't do this yet.",
    ...(bridge.platform === "web"
      ? {}
      : { actionProps: { children: "Update Server…", onClick: update } }),
  });
}
