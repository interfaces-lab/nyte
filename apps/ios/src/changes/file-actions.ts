import { createContext, use, useState } from "react";
import type { SFSymbol } from "expo-symbols";
import { SdkError } from "@nyte-ai/sdk";
import type { WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useOpenOnMac } from "../remote/open-on-mac.tsx";
import { toast } from "../ui/toast.tsx";
import type { FileChange } from "./diff-lines.ts";
import { canQuickLook, quickLookHostFile } from "./quick-look.ts";

/** One item of a file row's context menu. */
export interface FileAction {
  readonly title: string;
  readonly systemImage: SFSymbol;
  readonly run: () => void;
}

/** A file row's context menu: its items, and why they can't run now when the host is out of reach. */
export interface FileMenu {
  readonly actions: readonly FileAction[];
  readonly refusal: string | undefined;
}

export interface FileActions {
  readonly menu: (file: FileChange) => FileMenu;
  /** The file Quick Look is downloading, which shows busy. */
  readonly previewing: string | undefined;
}

/** The screen's file actions, which every file row reads. */
export const FileActionsContext = createContext<FileActions | undefined>(undefined);

export function useFileActionsContext(): FileActions {
  const actions = use(FileActionsContext);

  if (actions === undefined) throw new Error("A file row needs the screen’s file actions.");

  return actions;
}

/** Quick Look and Open on Mac for the files in `workspace`. Both need the host, so they refuse while it is out of reach. */
export function useFileActions(workspace: WorkspaceId | undefined): FileActions {
  const { client, host, newerHost } = useHost();
  const status = useHostStatus().status;
  const mac = useOpenOnMac("file.open");
  const [previewing, setPreviewing] = useState<string>();

  const refusal =
    hostUnavailableReason(status, host.name) ??
    (workspace === undefined ? "This chat\u2019s folder isn\u2019t known yet." : undefined);

  const preview = (folder: WorkspaceId, path: string) => {
    if (previewing !== undefined) return;
    setPreviewing(path);
    void quickLookHostFile(client, folder, path)
      .catch((cause: unknown) =>
        toast.error(
          `Couldn\u2019t preview ${fileName(path)}`,
          cause instanceof Error && !(cause instanceof SdkError)
            ? cause.message
            : describeHostError(cause, newerHost),
        ),
      )
      .finally(() => setPreviewing(undefined));
  };

  const inWorkspace = (run: (folder: WorkspaceId) => void) => () => {
    if (workspace !== undefined) run(workspace);
  };

  const menu = (file: FileChange): FileMenu => {
    if (file.status === "deleted") return { actions: [], refusal };

    const quickLook: FileAction[] = canQuickLook
      ? [
          {
            title: "Quick Look",
            systemImage: "eye",
            run: inWorkspace((folder) => preview(folder, file.path)),
          },
        ]
      : [];

    const openOnMac: FileAction[] =
      mac === undefined
        ? []
        : [
            {
              title: `Open on ${mac.name}`,
              systemImage: "laptopcomputer",
              run: inWorkspace((folder) =>
                mac.open(() =>
                  macFilePath({ client, workspace: folder, path: file.path, mac: mac.name }),
                ),
              ),
            },
          ];

    return { actions: [...quickLook, ...openOnMac], refusal };
  };

  return { menu, previewing };
}

export function fileName(path: string): string {
  return path.split("/").findLast(Boolean) ?? path;
}

async function macFilePath({
  client,
  workspace,
  path,
  mac,
}: {
  client: HostClient;
  workspace: WorkspaceId;
  path: string;
  mac: string;
}): Promise<{ path: string }> {
  const target = (await client.workspace(workspace).info()).target;

  if (!("path" in target)) throw new Error(`This folder isn\u2019t on ${mac}.`);

  return { path: `${target.path.replace(/\/+$/u, "")}/${path}` };
}
