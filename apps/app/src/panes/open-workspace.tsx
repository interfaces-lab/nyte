import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { Dialog } from "@nyte-ai/ui/dialog";
import { toast } from "@nyte-ai/ui/toast";
import { create, props } from "@stylexjs/stylex";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { Activation, FolderTrust, WorkspaceId } from "@nyte-ai/sdk";
import { Button } from "@nyte-ai/ui/button";
import { keys, queryClient } from "../data/query-client.ts";
import { commitHostWorkspace, trustWorkspace } from "../data/workspaces.ts";
import { errorMessage } from "../contract/errors.ts";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { nyte } from "../contract/nyte.ts";
import type { HostState } from "../contract/nyte.ts";
import type { OpenWorkspaceOutcome } from "../contract/bridge.ts";

const styles = create({
  popup: {
    gap: space.s3,
    width: "min(460px, calc(100vw - 48px))",
    padding: space.s5,
  },
  title: { lineHeight: type.leadingBase },
  path: {
    padding: `${space.s1_5} ${space.s2_5}`,
    borderRadius: radius.control,
    backgroundColor: role.bgMutedTranslucent,
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontCode,
    lineHeight: type.leadingCode,
    overflowWrap: "anywhere",
    userSelect: "text",
  },
});

interface TrustPrompt {
  readonly workspace: WorkspaceId;
  readonly path: string;
  readonly parent: string | null;
}

let prompt: TrustPrompt | undefined;

const offered = new Set<WorkspaceId>();

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function setPrompt(next: TrustPrompt | undefined): void {
  prompt = next;

  for (const listener of listeners) listener();
}

function grant(workspace: WorkspaceId, at: "folder" | "parent" = "folder"): void {
  void trustWorkspace(workspace, at).catch((cause: unknown) =>
    toast.add({
      type: "error",
      title: "Couldn't trust this folder",
      description: errorMessage(cause),
    }),
  );
}

export function handleOpenOutcome(outcome: OpenWorkspaceOutcome): void {
  setPrompt(undefined);

  if (outcome.kind === "failed") {
    toast.add({
      type: "error",
      title: "Couldn't open folder",
      id: "workspace-open",
      description: outcome.message,
      timeout: 0,
    });

    return;
  }

  toast.close("workspace-open");

  if (outcome.kind === "cancelled") return;
  commitHostWorkspace(outcome.workspace);
  void queryClient.invalidateQueries({ queryKey: keys.workspaces, exact: true });
  offered.delete(outcome.workspace.id);
  observeTrust(outcome.workspace.id, outcome.workspace.path, outcome.trust);
}

export async function activateWorkspace(path: string | null): Promise<boolean> {
  const current = queryClient.getQueryData<HostState>(keys.host)?.workspace?.path ?? null;

  if (path === current) return true;

  if (path === null) {
    commitHostWorkspace(undefined);

    return true;
  }

  const outcome = await nyte.host.openWorkspace({ path });
  handleOpenOutcome(outcome);

  return outcome.kind === "opened";
}

let failedShown = false;

export function observeTrust(workspace: WorkspaceId, path: string, trust: FolderTrust): void {
  const notice = trust.state === "undecided" || trust.state === "untrusted" ? trust.notice : null;

  if (notice === null || offered.has(workspace)) return;
  offered.add(workspace);

  if (trust.state === "undecided") {
    setPrompt({ workspace, path, parent: trust.parent });

    return;
  }

  if (trust.state !== "untrusted") return;
  const id = `workspace-trust-${workspace}`;
  const reason =
    trust.by.kind === "setting"
      ? "Project trust is set to never in Settings."
      : trust.by.path === null || trust.by.path === path
        ? "You chose not to trust it."
        : `You chose not to trust ${trust.by.path}.`;

  toast.add({
    title: "This folder isn't trusted",
    description: `Its skills, plugins and MCP servers didn't load. ${reason}`,
    id,
    timeout: 0,
    actionProps: {
      children: "Trust Folder",
      onClick: () => {
        toast.close(id);
        grant(workspace);
      },
    },
  });
}

export function observeActivation(activation: Activation): void {
  if (activation.kind !== "unavailable") toast.close("workspace-unavailable");

  switch (activation.kind) {
    case "inactive":
      return;
    case "unavailable":
      toast.add({
        type: "error",
        title:
          activation.reason === "unreachable"
            ? "Couldn't reach this session's workspace"
            : "Can't open this session's workspace",
        id: "workspace-unavailable",
        timeout: 0,
      });

      return;
    case "failed":
      failedShown = true;
      toast.add({
        type: "error",
        title: "Plugins failed to load",
        id: "plugins-failed",
        timeout: 0,
      });

      return;
    case "active":
      if (!failedShown) return;
      failedShown = false;
      toast.close("plugins-failed");

      return;
    default: {
      const _exhaustive: never = activation;

      return _exhaustive;
    }
  }
}

export function folderPicker(
  handle: (outcome: OpenWorkspaceOutcome) => void = handleOpenOutcome,
): (() => void) | undefined {
  const pick = nyte.host.pickWorkspace;

  return pick === undefined ? undefined : () => void pick().then(handle);
}

export function WorkspaceDialogHost(): ReactElement | null {
  const asked = useSyncExternalStore(subscribe, () => prompt);

  if (asked === undefined) return null;

  const decide = (at: "folder" | "parent"): void => {
    setPrompt(undefined);
    grant(asked.workspace, at);
  };

  return (
    <Dialog.Root
      key={asked.workspace}
      defaultOpen
      onOpenChange={(open) => !open && setPrompt(undefined)}
    >
      <Dialog.Popup xstyle={styles.popup}>
        <Dialog.Title xstyle={styles.title}>Trust Folder</Dialog.Title>
        <div {...props(styles.path)}>{asked.path}</div>
        <Dialog.Description>
          This folder has its own skills, plugins or MCP servers. Trusting it loads them and lets
          Nyte run code and change files here.
        </Dialog.Description>
        <Dialog.Footer>
          <Button onClick={() => setPrompt(undefined)}>Not Now</Button>
          {asked.parent !== null && (
            <Button title={asked.parent} onClick={() => decide("parent")}>
              {`Trust ${asked.parent.split("/").findLast(Boolean) ?? asked.parent}`}
            </Button>
          )}
          <Button variant="solid" tone="primary" onClick={() => decide("folder")}>
            Trust Folder
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
