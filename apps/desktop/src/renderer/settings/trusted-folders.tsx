import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { FactRow } from "./connection-list.tsx";
import { SettingsSection } from "./rows.tsx";

export function TrustedFolders({
  connection,
}: {
  readonly connection: Connection;
}): ReactElement | null {
  const supported = useConnectionState(connection, () => connection.supports("workspace.trusted"));
  const open = useConnectionState(connection, (state) => state.kind === "open");
  const [folders, setFolders] = useState<readonly string[] | undefined>(undefined);

  const read = (): void =>
    void connection.call("workspace.trusted", {}).then(
      (listed) => setFolders(listed.folders),
      () => undefined,
    );

  const readNow = useEffectEvent(read);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the list each time the server is back
  useEffect(() => {
    if (open && supported) readNow();
  }, [open, supported]);

  const remove = useMutation({
    mutationFn: (folder: string) => connection.call("workspace.trust", { folder }),
    onSuccess: read,
    onError: (cause) =>
      toast.add({
        type: "error",
        title: "Couldn't remove the folder's trust",
        description: errorMessage(cause),
      }),
  });

  if (!supported || folders === undefined) return null;

  return (
    <SettingsSection
      title="Trusted Folders"
      description="Agents are given a trusted folder's instructions and skills, and what it declares is started. This covers the folders below it"
    >
      {folders.length === 0 && <FactRow title="No trusted folders" />}
      {folders.map((folder) => (
        <FactRow key={folder} title={folder}>
          <Button
            iconOnly
            icon="trash"
            aria-label={`Remove ${folder}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(folder)}
          />
        </FactRow>
      ))}
    </SettingsSection>
  );
}
