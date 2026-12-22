import { toast } from "@nyte-ai/ui/toast";
import { useEffect, useRef } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useShellValue } from "../lib/shell-value.ts";
import { SERVER_TOO_OLD_TOAST, useServerUpdate } from "./server-update.ts";

const APP = "app-update";

const SERVER = "server-restart";

const BACK_MS = 2500;

function relaunch(): void {
  getShellBridge()
    .restartToUpdate()
    .catch((cause: unknown) =>
      toast.add({ type: "error", title: `Couldn't restart Nyte: ${errorMessage(cause)}` }),
    );
}

export function UpdateToasts(): null {
  const bridge = getShellBridge();
  const updates = useShellValue(
    () => bridge.getUpdates(),
    (listener) => bridge.onUpdatesChange(listener),
  );
  const ready =
    updates?.staged?.version ??
    (updates?.state.kind === "ready" ? updates.state.version : undefined);
  const server = useServerUpdate()?.kind;
  const before = useRef(server);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- The toast store lives outside React, and this toast follows the update main has ready.
  useEffect(() => {
    if (ready === undefined) return undefined;
    toast.add({
      id: APP,
      type: "info",
      title: `Nyte ${ready} is ready`,
      description: "Your chats and terminals keep running.",
      timeout: 0,
      actionProps: { children: "Restart Nyte", onClick: relaunch },
    });

    return () => toast.close(APP);
  }, [ready]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- The toast store lives outside React, and this toast follows the restart main is making.
  useEffect(() => {
    const restarted = before.current === "restarting";

    before.current = server;

    if (server === "restarting") {
      toast.close(SERVER_TOO_OLD_TOAST);
      toast.add({ id: SERVER, type: "loading", title: "Restarting the server…", timeout: 0 });
    } else if (restarted && server === "current") {
      toast.add({ id: SERVER, type: "success", title: "The server is back", timeout: BACK_MS });
    } else if (restarted) {
      toast.close(SERVER);
    }
  }, [server]);

  return null;
}
