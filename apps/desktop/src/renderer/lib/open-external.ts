import { toast } from "@nyte-ai/ui/toast";
import { getShellBridge } from "./shell-bridge.ts";

export function openExternal(url: string, title?: string): void {
  void getShellBridge()
    .openExternal(url)
    .catch((cause: unknown) =>
      toast.add({
        type: "error",
        title: title ?? `Couldn't open ${URL.parse(url)?.host ?? "the link"}.`,
        description: cause instanceof Error ? cause.message : String(cause),
      }),
    );
}
