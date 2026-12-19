import { useSyncExternalStore } from "react";
import { Alert } from "react-native";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { runIsActive } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { openInInbox } from "../inbox/inbox-tab-navigation.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";

const MERGE_PROMPT =
  "Squash these changes into one commit and merge the branch into its base. If this work isn't on a branch, ask me first. Report the result.";

/**
 * Changed Files' Ask to Merge: hidden while there is nothing to merge or the agent waits on the
 * person, and busy while the agent runs or a message to it is still on its way.
 */
export type MergeAction =
  | { readonly kind: "hidden" }
  | { readonly kind: "busy" }
  | { readonly kind: "ready"; readonly ask: () => void };

/**
 * Asks the chat's agent to squash and merge its changes, after a confirmation, then goes back to
 * the chat. The outbox keeps the message until the server takes it; one the server refuses stays
 * in the chat with why.
 */
export function useMergeAction({
  connection,
  chat,
  runs,
  host,
}: {
  connection: Connection;
  chat: IdChat;
  /** The chat's runs as `turns.watch` sends them, or undefined before it does. */
  runs: readonly ChatsRunView[] | undefined;
  host: string;
}): MergeAction {
  const unsent = useSyncExternalStore(connection.outbox.subscribe, connection.outbox.get);
  const active = runs?.find((run) => runIsActive(run));
  const changed = runs?.some((run) => (run.changes?.files.length ?? 0) > 0) === true;

  if (!changed || active?.waiting !== undefined) return { kind: "hidden" };

  if (
    active !== undefined ||
    unsent.some((message) => message.chat === chat && message.state === "sending")
  ) {
    return { kind: "busy" };
  }

  const merge = () => {
    try {
      connection.outbox.send({ chat, text: MERGE_PROMPT });
    } catch (cause: unknown) {
      haptic("error");
      toast.error("Couldn\u2019t ask to merge", describeError(cause));

      return;
    }

    haptic("success");
    openInInbox({ pathname: "/chat/[id]", params: { id: chat } });
  };

  return {
    kind: "ready",
    ask: () =>
      Alert.alert(
        "Ask to Merge?",
        `The agent on ${host} squashes these changes and merges the branch into its base.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Ask to Merge", isPreferred: true, onPress: merge },
        ],
      ),
  };
}
