import { BYTES_SUBPROTOCOL } from "@nyte-ai/sdk/server/bytes";
import type { Connection } from "@nyte-ai/sdk/connect";
import { nyteForward } from "../../modules/nyte-forward/src/nyte-forward.ts";
import { webAddress } from "../chat/link-targets.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { describeError } from "./connection.ts";
import { createForwards } from "./forwards.ts";
import type { Forwards } from "./forwards.ts";
import { hostSocket } from "./tailnet.ts";

/** The forwards of the connection to the computer at `address`. Close them with the connection. */
export function hostForwards(address: string, connection: Connection): Forwards {
  const dataUrl = `${address.replace(/^http/u, "ws").replace(/\/$/u, "")}/api/data`;

  return createForwards(
    {
      answers: async (target) =>
        !connection.supports("ports.check") || (await connection.call("ports.check", target)).open,
      ticket: async (target) => (await connection.call("ports.forward", target)).ticket,
      dataSocket: () => hostSocket(dataUrl, BYTES_SUBPROTOCOL),
    },
    () => new nyteForward.LoopbackListener(),
  );
}

/** Shows a link to the computer's localhost in Safari inside the app, or says why it can't. */
export async function openForwardedPage(
  url: string,
  computer: string,
  forwards: Forwards,
): Promise<boolean> {
  const fail = (reason: string): false => {
    haptic("error");
    toast.error(`Couldn't open ${webAddress(url)}`, reason);

    return false;
  };

  try {
    const link = await forwards.open(url);

    if (link.kind === "closed") {
      return fail(`Nothing answers on port ${String(link.port)} on ${computer}.`);
    }

    await nyteForward.browse(link.url);

    return true;
  } catch (cause) {
    return fail(describeError(cause));
  }
}
