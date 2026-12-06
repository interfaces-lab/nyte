import { Alert, Keyboard } from "react-native";
import { router } from "expo-router";
import { asId } from "@nyte-ai/schema";
import type { QuestionAnswers } from "@nyte-ai/plugin/question/schema";
import type { ActOutcome, HeadName, JobId, PartId, SessionId, SessionInfo } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { useChatDraft } from "../composer/drafts.ts";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { chatFor } from "../computers/live.ts";
import { dropTranscripts } from "../store/transcripts.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import type { AskedQuestion } from "../answers/open-question.ts";
import type { TranscriptRow } from "./transcript.ts";
import { MAIN_HEAD } from "./use-chat-view.ts";

type UserRow = Extract<TranscriptRow, { kind: "user" }>;

/** What the person can do to a chat on the host. Each refuses with `away` while the host can't act. */
export interface ChatActions {
  readonly stop: () => void;
  /** Stops the chat's background terminals: one, or all of them at once. */
  readonly stopTerminals: (jobs: readonly JobId[]) => void;
  readonly edit: (row: UserRow, text: string) => void;
  readonly sendNow: (row: UserRow) => void;
  readonly withdraw: (row: UserRow) => void;
  readonly rename: () => void;
  /** Opens the model sheet for this head, where its model and thinking level are set. */
  readonly chooseModel: () => void;
  readonly togglePin: () => void;
  readonly remove: () => void;
  readonly answer: (
    asked: AskedQuestion,
    answers: QuestionAnswers,
  ) => Promise<ActOutcome<unknown> | undefined>;
  readonly report: (part: PartId, message: string) => void;
}

export function useChatActions({
  session,
  head,
  row,
  away,
  reloadRow,
}: {
  session: SessionId;
  head: HeadName | undefined;
  row: SessionInfo | undefined;
  /** Why the host can't act now, or undefined while it can. */
  away: string | undefined;
  reloadRow: () => void;
}): ChatActions {
  const { client, store, newerHost } = useHost();
  const setDraft = useChatDraft(session)[1];
  const handle = client.session(session);
  const headHandle = head === undefined ? handle : handle.head(head);
  const pinned = row?.pinned === true;

  const toastFailure = (title: string) => (cause: unknown) => {
    toast.error(title, describeHostError(cause, newerHost));
  };

  const whileReachable = (title: string, act: () => void) => {
    if (away === undefined) {
      act();

      return;
    }

    haptic("error");
    toast.error(title, away);
  };

  return {
    stop: () => stopRun({ client, session, head, away, newerHost }),
    stopTerminals: (jobs) =>
      whileReachable("Couldn't stop", () => {
        const workspace = row?.workspace;

        if (workspace === undefined) return;
        haptic("medium");
        void Promise.all(jobs.map((job) => client.workspace(workspace).job(job).stop())).catch(
          toastFailure("Couldn't stop"),
        );
      }),
    edit: (message, text) =>
      whileReachable("Couldn't edit the message", () => {
        void handle
          .receipt(asId<"receipt">(message.message))
          .stop()
          .then(() => setDraft((draft) => (draft.trim() === "" ? text : `${text}\n\n${draft}`)))
          .catch(toastFailure("Couldn't edit the message"));
      }),
    sendNow: (message) =>
      whileReachable("Couldn't send it now", () => {
        void headHandle
          .revise(message.message, message.content, { delivery: "steer" })
          .catch(toastFailure("Couldn't send it now"));
      }),
    withdraw: (message) =>
      whileReachable("Couldn't remove the message", () => {
        void handle
          .receipt(asId<"receipt">(message.message))
          .stop()
          .catch(toastFailure("Couldn't remove the message"));
      }),
    rename: () =>
      whileReachable("Couldn't rename", () => {
        Keyboard.dismiss();
        Alert.prompt(
          "Rename Chat",
          undefined,
          (entered) => {
            const name = entered?.trim() ?? "";

            if (name === "") return;
            void handle.update({ name }).then(reloadRow, toastFailure("Couldn't rename"));
          },
          "plain-text",
          row?.name ?? "",
        );
      }),
    chooseModel: () =>
      whileReachable("Can't change the model", () => {
        Keyboard.dismiss();
        router.push({ pathname: "/model", params: { session, head: head ?? MAIN_HEAD } });
      }),
    togglePin: () => {
      const title = pinned ? "Couldn't unpin" : "Couldn't pin";

      whileReachable(title, () => {
        void handle.update({ pinned: !pinned }).then(reloadRow, toastFailure(title));
      });
    },
    remove: () =>
      whileReachable("Couldn't delete", () =>
        Alert.alert("Delete Chat", "This can't be undone.", [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete Chat",
            style: "destructive",
            onPress: () => {
              void handle.remove().then((outcome) => {
                if (outcome.kind === "removed") {
                  dropTranscripts(store.records, session);
                  router.back();

                  return;
                }

                toast.error(
                  "Couldn't delete",
                  outcome.kind === "busy"
                    ? "Stop the chat first."
                    : "Its subagent chats are still here.",
                );
              }, toastFailure("Couldn't delete"));
            },
          },
        ]),
      ),
    answer: (asked, answers) => {
      if (away !== undefined) return Promise.resolve({ kind: "failed", message: away });

      return client
        .session(asked.session)
        .part(asked.question.part)
        .act("answer", { answers })
        .catch(() => undefined);
    },
    report: (part, message) => {
      void handle
        .part(part)
        .act("report", { message })
        .catch(() => undefined);
    },
  };
}

/** Stops the head's run, or says why it can't while the host is away. */
export function stopRun({
  client,
  session,
  head,
  away,
  newerHost,
}: {
  client: HostClient;
  session: SessionId;
  head: HeadName | undefined;
  away: string | undefined;
  newerHost: boolean;
}): void {
  if (away !== undefined) {
    haptic("error");
    toast.error("Couldn't stop", away);

    return;
  }

  haptic("medium");
  void chatFor(client, session, head ?? MAIN_HEAD)
    .stop()
    .catch((cause: unknown) => toast.error("Couldn't stop", describeHostError(cause, newerHost)));
}
