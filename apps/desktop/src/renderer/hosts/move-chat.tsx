import type { IdChat } from "@nyte-ai/sdk/server";
import { folderBasename } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { MenuItem, MenuSub, MenuSubContent, MenuSubTrigger } from "@nyte-ai/ui/menu";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast } from "@nyte-ai/ui/toast";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import type {
  ApplyEnd,
  HostPick,
  HostsBridge,
  LandEnd,
  LeftBehind,
} from "../../shared/hosts-contract.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { hostsBridge, shownHost, thisComputer, useHosts } from "../lib/hosts-bridge.ts";
import { CloneDialog } from "./clone-dialog.tsx";
import { showHostDialog } from "./dialogs.tsx";
import { hostStyles as styles } from "./hosts.stylex.ts";
import { showHost } from "./show-host.ts";

const MOVING_TOAST = "moving-between-hosts";
const NAMED = 5;

const countFiles = (count: number): string => `${String(count)} ${count === 1 ? "file" : "files"}`;

function LeftBehindList({ left }: { readonly left: readonly LeftBehind[] }): ReactElement {
  return (
    <ul {...props(text.base, styles.names)}>
      {left.slice(0, NAMED).map(({ path, reason }) => (
        <li key={path}>
          {path} {reason}
        </li>
      ))}
      {left.length > NAMED && <li>{countFiles(left.length - NAMED)} more</li>}
    </ul>
  );
}

/** Names what a move couldn't carry before the window leaves for the other host. */
export function LeftBehindDialog({
  left,
  onContinue,
  onClose,
}: {
  readonly left: readonly LeftBehind[];
  readonly onContinue: () => void;
  readonly onClose: () => void;
}): ReactElement {
  const done = (): void => {
    onClose();
    onContinue();
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && done()}>
      <Dialog.Popup>
        <Dialog.Header>
          <Dialog.Title>Some changes stayed behind</Dialog.Title>
          <Dialog.Description>
            Everything else moved. Copy these yourself if needed.
          </Dialog.Description>
        </Dialog.Header>
        <LeftBehindList left={left} />
        <Dialog.Footer>
          <Button variant="solid" tone="primary" onClick={done}>
            Open Chat
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}

interface Moving {
  readonly chat: IdChat;
  readonly folder: string;
  readonly host: HostPick;
  readonly name: string;
}

async function moveChat(bridge: HostsBridge, moving: Moving): Promise<void> {
  const { chat, folder, host, name } = moving;

  toast.add({ id: MOVING_TOAST, type: "loading", title: `Moving the chat to ${name}`, timeout: 0 });

  try {
    const end = await bridge.moveChat({ chat, folder, host });

    toast.close(MOVING_TOAST);

    if (end.kind === "no-project") {
      showHostDialog((close) => (
        <CloneDialog
          title={`Clone the project on ${name}?`}
          description={`${name} doesn’t have this chat’s repository yet.`}
          url={end.remote}
          path={end.path}
          confirmLabel="Clone and Move"
          clone={(input) => bridge.clone({ host, ...input })}
          onCloned={() => void moveChat(bridge, moving)}
          onClose={close}
        />
      ));

      return;
    }
    const go = (): void => showHost(host, name, end.chat);

    if (end.left.length === 0) go();
    else {
      showHostDialog((close) => (
        <LeftBehindDialog left={end.left} onContinue={go} onClose={close} />
      ));
    }
  } catch (cause) {
    toast.add({
      id: MOVING_TOAST,
      type: "error",
      title: `Couldn’t move the chat to ${name}.`,
      description: errorMessage(cause),
    });
  }
}

type Landed = Extract<LandEnd, { readonly kind: "landed" }>;

export function LandedDialog({
  bridge,
  landed,
  onClose,
}: {
  readonly bridge: Pick<HostsBridge, "apply">;
  readonly landed: Landed;
  readonly onClose: () => void;
}): ReactElement {
  const [end, setEnd] = useState<ApplyEnd>();
  const [failure, setFailure] = useState<string>();
  const apply = useMutation({
    mutationFn: () => bridge.apply({ move: landed.move, folder: landed.folder }),
    onSuccess: setEnd,
    onError: (cause) => setFailure(errorMessage(cause)),
  });
  const project = folderBasename(landed.folder) ?? landed.folder;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !apply.isPending && onClose()}>
      <Dialog.Popup aria-busy={apply.isPending}>
        <Dialog.Header>
          <Dialog.Title>Changes are on a new branch</Dialog.Title>
          <Dialog.Description>
            {landed.branch} in {project} has {countFiles(landed.files)} changed. Your checkout is as
            it was.
          </Dialog.Description>
        </Dialog.Header>
        {end === undefined && landed.mixed && (
          <p {...props(text.base, styles.error)}>
            The branch also has the uncommitted changes you sent, because the agent edited the same
            lines.
          </p>
        )}
        {end === undefined && landed.left.length > 0 && (
          <div {...props(styles.field)}>
            <span {...props(text.base)}>Not on the branch:</span>
            <LeftBehindList left={landed.left} />
          </div>
        )}
        {end?.kind === "applied" && (
          <p role="status" {...props(text.base, styles.error)}>
            Applied to {project}. The changes are uncommitted, next to your own.
          </p>
        )}
        {end?.kind === "conflicts" && (
          <div role="alert" {...props(styles.field)}>
            <p {...props(text.base, intent.danger, styles.error)}>
              Nothing was applied. You changed the same lines here. Merge the branch instead.
            </p>
            <LeftBehindList
              left={end.files.map((path) => ({ path, reason: "changed on both sides" }))}
            />
          </div>
        )}
        {failure !== undefined && (
          <p role="alert" {...props(text.base, intent.danger, styles.error)}>
            {failure}
          </p>
        )}
        <Dialog.Footer>
          <Button
            variant={end === undefined ? undefined : "solid"}
            disabled={apply.isPending}
            onClick={onClose}
          >
            Done
          </Button>
          {end === undefined && (
            <Button
              variant="solid"
              tone="primary"
              loading={apply.isPending}
              onClick={() => {
                setFailure(undefined);
                apply.mutate();
              }}
            >
              Apply to Checkout
            </Button>
          )}
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}

async function landChanges(bridge: HostsBridge, folder: string): Promise<void> {
  const here = thisComputer();

  toast.add({
    id: MOVING_TOAST,
    type: "loading",
    title: `Bringing the changes to ${here}`,
    timeout: 0,
  });

  try {
    const end = await bridge.land(folder);

    toast.close(MOVING_TOAST);
    if (end.kind === "landed") {
      showHostDialog((close) => <LandedDialog bridge={bridge} landed={end} onClose={close} />);
    } else {
      toast.add({
        type: "error",
        title: `${here} doesn’t have this project.`,
        description: `Clone ${end.remote} here first.`,
      });
    }
  } catch (cause) {
    toast.add({
      id: MOVING_TOAST,
      type: "error",
      title: `Couldn’t bring the changes to ${here}.`,
      description: errorMessage(cause),
    });
  }
}

/** What a chat's menu offers with other hosts paired. */
export function MoveChatItems({
  chat,
  folder,
  idle,
}: {
  readonly chat: IdChat;
  readonly folder: string | undefined;
  readonly idle: boolean;
}): ReactElement | null {
  const bridge = hostsBridge();
  const hosts = useHosts();
  const current = shownHost();

  if (bridge === undefined || folder === undefined || (hosts.length === 0 && current === null)) {
    return null;
  }
  const waits = idle ? undefined : "Available when the agent is done";
  const places: readonly { readonly host: HostPick; readonly name: string }[] = [
    ...(current === null ? [] : [{ host: null, name: thisComputer() }]),
    ...hosts.filter(({ id }) => id !== current?.id).map(({ id, name }) => ({ host: id, name })),
  ];

  return (
    <>
      <MenuSub>
        <MenuSubTrigger icon="devices">Continue On</MenuSubTrigger>
        <MenuSubContent>
          {places.map(({ host, name }) => (
            <MenuItem
              key={host ?? "here"}
              icon={host === null ? "laptop" : "imac"}
              disabled={!idle}
              title={waits}
              onClick={() => void moveChat(bridge, { chat, folder, host, name })}
            >
              {name}
            </MenuItem>
          ))}
        </MenuSubContent>
      </MenuSub>
      {current !== null && (
        <MenuItem
          icon="arrow-down"
          disabled={!idle}
          title={waits}
          onClick={() => void landChanges(bridge, folder)}
        >
          Bring Changes to {thisComputer()}…
        </MenuItem>
      )}
    </>
  );
}
