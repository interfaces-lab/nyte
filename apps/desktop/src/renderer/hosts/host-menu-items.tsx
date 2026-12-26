import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import type { HostsBridge, ShellHost } from "../../shared/hosts-contract.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { hostsBridge, shownHost, thisComputer, useHosts } from "../lib/hosts-bridge.ts";
import { showHostDialog } from "./dialogs.tsx";
import { PairHostDialog } from "./pair-host-dialog.tsx";
import { showHost } from "./show-host.ts";

const HERE = "here";

function ForgetHost({
  bridge,
  host,
  onClose,
}: {
  readonly bridge: HostsBridge;
  readonly host: ShellHost;
  readonly onClose: () => void;
}): ReactElement {
  const [failure, setFailure] = useState<string>();
  const forget = useMutation({
    mutationFn: () => bridge.remove(host.id),
    onSuccess: onClose,
    onError: (cause) => setFailure(errorMessage(cause)),
  });

  return (
    <ConfirmDialog
      open
      pending={forget.isPending}
      error={failure}
      title={`Forget ${host.name}?`}
      description={`Drafts you left there are deleted. Its chats stay on ${host.name}, which lists this computer as paired until you unpair it there.`}
      confirmLabel="Forget Host"
      onClose={onClose}
      onConfirm={() => forget.mutate()}
    />
  );
}

/** The hosts this window can show. In a browser there is only the one that served the page. */
export function HostMenuItems({ name }: { readonly name: string }): ReactElement {
  const bridge = hostsBridge();
  const hosts = useHosts();
  const current = shownHost();

  if (bridge === undefined) {
    return (
      <MenuRadioGroup value={HERE}>
        <MenuRadioItem value={HERE} icon="laptop">
          {name}
        </MenuRadioItem>
      </MenuRadioGroup>
    );
  }

  return (
    <>
      <MenuRadioGroup
        value={current?.id ?? HERE}
        onValueChange={(value) => {
          if (typeof value !== "string" || value === (current?.id ?? HERE)) return;
          const host = hosts.find((each) => each.id === value);

          showHost(host?.id ?? null, host?.name ?? thisComputer());
        }}
      >
        <MenuRadioItem value={HERE} icon="laptop">
          {current === null ? name : thisComputer()}
        </MenuRadioItem>
        {hosts.map((host) => (
          <MenuRadioItem key={host.id} value={host.id} icon="imac">
            {host.name}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      <MenuSeparator />
      <MenuItem
        icon="plus"
        onClick={() =>
          showHostDialog((close) => <PairHostDialog bridge={bridge} onClose={close} />)
        }
      >
        Pair with a Host…
      </MenuItem>
      {current !== null && (
        <MenuItem
          icon="trash"
          onClick={() =>
            showHostDialog((close) => <ForgetHost bridge={bridge} host={current} onClose={close} />)
          }
        >
          Forget {current.name}…
        </MenuItem>
      )}
    </>
  );
}
