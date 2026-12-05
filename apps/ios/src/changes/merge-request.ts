import { useState } from "react";
import { Alert } from "react-native";
import { router } from "expo-router";
import type { SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { returnedDraft } from "../answers/send-answer.ts";
import { openQuestions } from "@nyte-ai/plugin/question/schema";
import type { SendOutcome } from "../chat/use-send.ts";
import { useChatDraft } from "../composer/drafts.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";

export const MERGE_PROMPT =
  "Squash these changes into one commit and merge the branch into its base. If this work isn't on a branch, ask me first. Report the result.";

/**
 * Changed Files' Ask to Merge: hidden while there is nothing to merge or the agent waits on a
 * question, and busy while the agent runs or the request is being sent.
 */
export type MergeAction =
  | { readonly kind: "hidden" }
  | { readonly kind: "busy" }
  | { readonly kind: "ready"; readonly ask: () => void };

/**
 * Asks the chat's agent to squash and merge its changes, after a confirmation. Once the host has
 * the message the screen goes back to the chat; a message the host later refuses returns to the
 * chat's draft so nothing is lost.
 */
export function useMergeAction({
  sessionId,
  view,
  host,
  send,
}: {
  sessionId: SessionId;
  view: HeadView | undefined;
  host: string;
  send: (text: string) => Promise<SendOutcome>;
}): MergeAction {
  const setDraft = useChatDraft(sessionId)[1];
  const [sending, setSending] = useState(false);

  if (view === undefined || view.changes.length === 0 || openQuestions(view).length > 0) {
    return { kind: "hidden" };
  }

  if (sending || view.execution.kind !== "idle") return { kind: "busy" };

  const merge = async () => {
    setSending(true);
    const outcome = await send(MERGE_PROMPT).catch((cause: unknown): SendOutcome => ({
      kind: "failed",
      error: cause instanceof Error ? cause.message : String(cause),
    }));
    setSending(false);

    if (outcome.kind === "failed") {
      haptic("error");
      toast.error("Couldn\u2019t ask to merge", outcome.error);

      return;
    }

    if (outcome.kind === "ignored") return;

    haptic("success");
    void outcome.answer.then((answer) => {
      if (answer.kind === "refused") setDraft((draft) => returnedDraft(draft, MERGE_PROMPT));
    });
    router.dismissTo({ pathname: "/chat/[id]", params: { id: sessionId } });
  };

  return {
    kind: "ready",
    ask: () =>
      Alert.alert(
        "Ask to Merge?",
        `The agent on ${host} squashes these changes and merges the branch into its base.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Ask to Merge", isPreferred: true, onPress: () => void merge() },
        ],
      ),
  };
}
