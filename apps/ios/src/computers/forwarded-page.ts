import { BYTES_SUBPROTOCOL } from "@nyte-ai/sdk/server/bytes";
import type { Connection } from "@nyte-ai/sdk/connect";
import { nyteForward } from "../../modules/nyte-forward/src/nyte-forward.ts";
import { webAddress } from "../chat/link-targets.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { describeError } from "./connection.ts";
import { forwardPort, localUrl, loopbackPort } from "./port-forward.ts";
import { hostSocket } from "./tailnet.ts";

/**
 * Opens `url`, a loopback link the host's agent wrote, in Safari inside the app: the port it names
 * on the host at `address` is open on this phone while the page is, and closes with it. Resolves
 * once the page shows, or with false and a toast when it can't.
 */
export async function openForwardedPage(
  url: string,
  address: string,
  connection: Connection,
): Promise<boolean> {
  const fail = (cause: unknown): false => {
    haptic("error");
    toast.error(`Couldn't open ${webAddress(url)}`, describeError(cause));

    return false;
  };
  const dataUrl = `${address.replace(/^http/u, "ws").replace(/\/$/u, "")}/api/data`;
  const listener = new nyteForward.LoopbackListener();

  try {
    const port = await forwardPort(
      loopbackPort(url),
      {
        ticket: async (port) => (await connection.call("ports.forward", { port })).ticket,
        dataSocket: () => hostSocket(dataUrl, BYTES_SUBPROTOCOL),
      },
      listener,
    );

    void nyteForward
      .browse(localUrl(url, port))
      .catch(fail)
      .finally(() => listener.stop());

    return true;
  } catch (cause) {
    return fail(cause);
  }
}
