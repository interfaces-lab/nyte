import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageOff } from "@nyte-ai/sdk/server";
import { Banner } from "@nyte-ai/ui/banner";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { useMutation } from "../lib/use-mutation.ts";

/** Why a file has no language features while its folder isn't trusted, with the way to trust it. */
export function LanguageOffBar({
  connection,
  off,
}: {
  readonly connection: Connection;
  readonly off: LanguageOff;
}): ReactElement | null {
  const [dismissed, setDismissed] = useState<string>();
  const { why, folder } = off;
  const trust = useMutation({
    mutationFn: (path: string) =>
      connection.call("workspace.trust", { folder: path, trusted: true }),
    onError: (cause) =>
      toast.add({
        type: "error",
        title: "Couldn't trust this folder",
        description: errorMessage(cause),
      }),
  });

  if (dismissed === why) return null;

  return (
    <Banner
      role="status"
      icon="circle-info"
      action={
        folder !== undefined && (
          <Button
            size="sm"
            variant="outline"
            title={folder}
            loading={trust.isPending}
            onClick={() => trust.mutate(folder)}
          >
            Trust Folder
          </Button>
        )
      }
      onDismiss={() => setDismissed(why)}
    >
      Language features are off: {why}.
    </Banner>
  );
}
