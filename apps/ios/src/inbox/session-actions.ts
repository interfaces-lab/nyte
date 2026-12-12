import { Alert } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { chatDisplayTitle } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useConnection, useHost } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import type { HostStatus } from "../computers/host-status.ts";
import { toast } from "../ui/toast.tsx";

/** What a swipe or a long press on a row can do to its chat. Each says why not while the server is out of reach. */
export interface SessionActions {
  readonly togglePin: (row: ChatsRow) => void;
  readonly rename: (row: ChatsRow) => void;
  /** Archives the chat, or brings an archived one back. */
  readonly toggleArchived: (row: ChatsRow) => void;
  readonly markRead: (row: ChatsRow) => void;
  /** Asks, then deletes the chat; `onRemoved` runs once the server has. */
  readonly remove: (row: ChatsRow, onRemoved?: () => void) => void;
}

export function useSessionActions(status: HostStatus): SessionActions {
  const connection = useConnection();
  const queries = useQueryClient();
  const refusal = hostUnavailableReason(status, useHost().host.name);

  const refused = (failure: string) => {
    if (refusal !== undefined) toast.error(failure, refusal);

    return refusal !== undefined;
  };

  const run = (failure: string, call: () => Promise<unknown>, done?: () => void) => {
    if (refused(failure)) return;

    call()
      .then(() => {
        done?.();
        return queries.invalidateQueries({ queryKey: ["chats.list"] });
      })
      .catch((cause: unknown) => toast.error(failure, describeError(cause)));
  };

  return {
    togglePin: (row) =>
      run(row.pinned === true ? "Couldn't unpin" : "Couldn't pin", () =>
        connection.call("chats.update", { chat: row.id, pinned: row.pinned !== true }),
      ),
    rename: (row) => {
      if (refused("Couldn't rename")) return;

      Alert.prompt(
        "Rename Chat",
        undefined,
        (entered) => {
          const title = entered?.trim() ?? "";

          if (title !== "") {
            run("Couldn't rename", () => connection.call("chats.update", { chat: row.id, title }));
          }
        },
        "plain-text",
        row.title,
      );
    },
    toggleArchived: (row) =>
      run(row.archived === true ? "Couldn't unarchive" : "Couldn't archive", () =>
        connection.call("chats.archive", { chat: row.id, archived: row.archived !== true }),
      ),
    markRead: (row) =>
      run("Couldn't mark as read", () =>
        connection.call("chats.mark_read", { chat: row.id, sequence: row.sequence }),
      ),
    remove: (row, onRemoved) => {
      if (refused("Couldn't delete")) return;

      Alert.alert(`Delete “${chatDisplayTitle(row)}”?`, "This chat and its history are deleted.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () =>
            run(
              "Couldn't delete",
              () => connection.call("chats.delete", { chat: row.id }),
              onRemoved,
            ),
        },
      ]);
    },
  };
}
