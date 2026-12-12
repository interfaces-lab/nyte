import { Alert } from "react-native";
import { randomUUID } from "expo-crypto";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { describeError } from "../computers/connection.ts";
import { projectName } from "../composer/projects.ts";
import { toast } from "../ui/toast.tsx";
import { typedFolder } from "./folder-path.ts";

const BUSY = "A chat in this folder is still working. Stop it, then try again.";

/**
 * Asks for a folder's path on the server's machine and adds it. A path that can't be one, or one
 * the server refuses, asks again with what was typed.
 */
export function promptAddFolder({
  connection,
  host,
  known,
  typed = "",
}: {
  connection: Connection;
  host: string;
  known: readonly string[];
  typed?: string;
}): void {
  const retry = (text: string, message: string) =>
    Alert.alert("Couldn’t add the folder", message, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Edit",
        isPreferred: true,
        onPress: () => promptAddFolder({ connection, host, known, typed: text }),
      },
    ]);

  Alert.prompt(
    "Add Folder",
    `Its path on ${host}, such as ~/Developer/app.`,
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Add",
        isPreferred: true,
        onPress: (text?: string) => {
          const folder = typedFolder(text ?? "", known);

          if (folder.kind === "invalid") {
            retry(text ?? "", folder.message);

            return;
          }

          connection
            .call("workspaces.add", { id: `workspace_${randomUUID()}`, path: folder.path })
            .catch((cause: unknown) => retry(text ?? "", describeError(cause)));
        },
      },
    ],
    "plain-text",
    typed,
    "url",
  );
}

/** Asks for a folder's new name. An empty name keeps the one it has. */
export function promptRenameFolder(connection: Connection, folder: WorkspacesWorkspace): void {
  const current = projectName(folder);

  Alert.prompt(
    "Rename Folder",
    undefined,
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Rename",
        isPreferred: true,
        onPress: (text?: string) => {
          const name = text?.trim() ?? "";

          if (name === "" || name === current) return;
          connection
            .call("workspaces.update", { workspace: folder.id, name })
            .catch((cause: unknown) =>
              toast.error(`Couldn’t rename ${current}`, describeError(cause)),
            );
        },
      },
    ],
    "plain-text",
    current,
  );
}

/** Asks before removing a folder from the server's list. Its chats and its files stay. */
export function confirmRemoveFolder(connection: Connection, folder: WorkspacesWorkspace): void {
  const name = projectName(folder);

  Alert.alert(
    `Remove ${name}?`,
    "It leaves your folders. Its chats stay and move to Home, and its files stay on disk.",
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          connection.call("workspaces.remove", { workspace: folder.id }).then(
            (outcome) => {
              if (outcome.kind === "busy") Alert.alert(`Couldn’t remove ${name}`, BUSY);
            },
            (cause: unknown) => toast.error(`Couldn’t remove ${name}`, describeError(cause)),
          );
        },
      },
    ],
  );
}

/** Pins a folder to the top of the list, or unpins it. */
export function setFolderPinned(
  connection: Connection,
  folder: WorkspacesWorkspace,
  pinned: boolean,
): void {
  connection
    .call("workspaces.update", { workspace: folder.id, pinned })
    .catch((cause: unknown) =>
      toast.error(
        `Couldn’t ${pinned ? "pin" : "unpin"} ${projectName(folder)}`,
        describeError(cause),
      ),
    );
}

/**
 * Trusts a folder after asking, since its context files and skills then go into every run's prompt,
 * or stops trusting it.
 */
export function changeFolderTrust(
  connection: Connection,
  folder: WorkspacesWorkspace,
  trusted: boolean,
): void {
  const name = projectName(folder);
  const send = () =>
    connection
      .call("workspace.trust", { folder: folder.path, trusted })
      .catch((cause: unknown) =>
        toast.error(`Couldn’t change trust for ${name}`, describeError(cause)),
      );

  if (!trusted) {
    void send();

    return;
  }

  Alert.alert(
    `Trust ${name}?`,
    "Its context files, system prompt and skills go into every agent’s prompt in this folder. Trust only folders you know.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Trust", isPreferred: true, onPress: () => void send() },
    ],
  );
}
