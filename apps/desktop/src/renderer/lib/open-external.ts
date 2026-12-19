import { toast } from "@nyte-ai/ui/toast";
import { getShellBridge } from "./shell-bridge.ts";
import { errorMessage } from "../../shared/error-message.ts";

/** Opens `url` outside the app through the shell. A failure shows an error toast titled `title`, or one that names the URL's host. */
export function openExternal(url: string, title?: string): void {
  void getShellBridge()
    .openExternal(url)
    .catch((cause: unknown) =>
      toast.add({
        type: "error",
        title: title ?? `Couldn't open ${URL.parse(url)?.host ?? "the link"}.`,
        description: errorMessage(cause),
      }),
    );
}
