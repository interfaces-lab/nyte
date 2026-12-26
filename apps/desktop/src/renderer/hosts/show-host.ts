import type { IdChat } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import type { HostPick } from "../../shared/hosts-contract.ts";
import { hostsBridge } from "../lib/hosts-bridge.ts";

/** Turns this window to another host's server, or back to this machine's. */
export function showHost(host: HostPick, name: string, chat?: IdChat): void {
  void hostsBridge()
    ?.show(host, chat)
    .catch((cause: unknown) =>
      toast.add({
        type: "error",
        title: `Couldn’t open ${name}.`,
        description: errorMessage(cause),
      }),
    );
}
