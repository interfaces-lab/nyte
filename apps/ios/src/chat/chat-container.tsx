import { useState } from "react";
import { Alert, AppState, Keyboard } from "react-native";
import { css, html } from "react-strict-dom";
import { router, useFocusEffect, useIsFocused } from "expo-router";
import { Stack } from "expo-router/stack";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useHeaderHeight } from "expo-router/react-navigation";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import type { SFSymbol } from "expo-symbols";
import type { QuestionAnswers } from "@nyte-ai/plugin/question/schema";
import type { HeadName, SessionId } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { useChat, useSessions } from "../computers/live.ts";
import { describeHostError } from "../computers/connection.ts";
import { inboxRecord } from "../store/records.ts";
import { dropTranscripts } from "../store/transcripts.ts";
import { haptic } from "../ui/haptics.ts";
import { useKeyCommand } from "../ui/key-commands.ts";
import { navigationMenuAction } from "../ui/navigation-menu.tsx";
import { toast } from "../ui/toast.tsx";
import { TitleChip } from "../ui/chip.tsx";
import type { State } from "../ui/glyph.tsx";
import { space, tokens } from "../ui/theme.ts";
import { chatMark, openQuestion } from "./view-helpers.ts";
import type { AskedQuestion } from "./view-helpers.ts";
import type { QueuedActions } from "./messages.tsx";
import { useRemoteChat } from "./remote-chat.ts";
import { UnloadedChat } from "./unloaded-chat.tsx";
import { ModelPickerSheet } from "../composer/model-selector.tsx";
import { ChatScreen } from "./chat-screen.tsx";
import { indexDelegateNames } from "./delegate-names.ts";
import { useChatDraft } from "../composer/drafts.ts";
import { seeWhileForeground } from "./seen.ts";
import { rowStatus } from "../inbox/sessions.ts";
import { openOnMacMenuAction, useOpenOnMac } from "../remote/open-on-mac.tsx";

export function ChatContainer({ sessionId }: { sessionId: SessionId }) {
  const { client, newerHost, store } = useHost();
  const headerHeight = useHeaderHeight();
  const [head, setHead] = useState<HeadName>();
  const chat = useRemoteChat(client, sessionId, head);

  useFocusEffect(() => seeWhileForeground({ appState: AppState, tip: chat.tip, see: chat.see }));
  const focused = useIsFocused();

  useKeyCommand("back", focused && router.canGoBack() ? () => router.back() : undefined);

  const childSessions = useSessions(client, {
    parents: { kind: "children", session: sessionId },
  })?.sessions;

  const delegateNames = indexDelegateNames(childSessions ?? []);

  const asking = childSessions?.find((child) => sessionMark(child) === "waiting");

  const askingId = asking?.id;

  const askingView = useChat(client, askingId, undefined)?.view;

  const ownQuestion = chat.state === undefined ? undefined : openQuestion(chat.state);
  const childQuestion = askingView === undefined ? undefined : openQuestion(askingView);

  const question: AskedQuestion | undefined =
    ownQuestion !== undefined
      ? { session: sessionId, origin: undefined, question: ownQuestion }
      : askingId !== undefined && childQuestion !== undefined
        ? { session: askingId, origin: asking?.name ?? "A subagent", question: childQuestion }
        : undefined;

  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const mac = useOpenOnMac("chat.open");
  const [, setDraft] = useChatDraft(sessionId);
  const execution = chat.state?.execution;
  const finished = execution?.kind === "idle" && execution.lastRun !== null;
  const changes = chat.state?.changes ?? [];
  const review = finished && question === undefined && changes.length > 0 ? changes : undefined;
  const info = chat.info;
  const session = client.session(sessionId);
  const parentId = info?.parent ?? null;

  const parentInfo = useQuery({
    queryKey: ["session-info", parentId],
    queryFn: parentId === null ? skipToken : () => client.session(parentId).info(),
  });

  const parent =
    parentId === null || info?.side === true
      ? undefined
      : { name: parentInfo.data?.name ?? undefined };

  const report = (title: string) => (cause: unknown) => {
    toast.error(title, describeHostError(cause, newerHost));
  };

  const answer = (asked: AskedQuestion, answers: QuestionAnswers) => {
    if (chat.away !== undefined) {
      return Promise.resolve({ kind: "failed" as const, message: chat.away });
    }

    return client
      .session(asked.session)
      .part(asked.question.part)
      .act("answer", { answers })
      .catch(() => undefined);
  };

  const withHost = (title: string, action: () => void) => {
    if (chat.away === undefined) {
      action();

      return;
    }

    toast.error(title, chat.away);
  };

  const queued: QueuedActions = {
    edit: (item, text) => {
      void chat
        .withdraw(item.message)
        .then(() => setDraft((current) => (current.trim() === "" ? text : `${text}\n\n${current}`)))
        .catch(report("Couldn't edit the message"));
    },
    sendNow: (item) => {
      void chat.steerNow(item.message, item.content).catch(report("Couldn't send it now"));
    },
    remove: (item) => {
      void chat.withdraw(item.message).catch(report("Couldn't remove the message"));
    },
  };

  const savedRow = inboxRecord
    .read(store.records)
    ?.value.sessions.find((row) => row.id === sessionId);

  const name = (info?.name ?? savedRow?.name)?.trim() ?? "";
  const mark = chatMark(head === undefined ? info : undefined, execution);

  const header = (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View>
          <TitleChip title={name === "" ? "Conversation" : name} state={chipState(mark)} />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Conversation options">
          <Stack.Toolbar.Menu inline>
            {navigationMenuAction({
              href: `/review/${sessionId}`,
              icon: "checklist",
              children: "Review Changes",
            })}
            {childSessions !== undefined && childSessions.length > 0 ? (
              <Stack.Toolbar.Menu icon="person.2.fill" title="Subagents">
                <Stack.Toolbar.Label>Subagents</Stack.Toolbar.Label>
                {childSessions.map((child) => (
                  <Stack.Toolbar.MenuAction
                    key={child.id}
                    icon={subagentIcon(sessionMark(child))}
                    subtitle={rowStatus(child)}
                    onPress={() => {
                      Keyboard.dismiss();
                      router.push(`/chat/${child.id}`);
                    }}
                  >
                    {child.name ?? "Subagent"}
                  </Stack.Toolbar.MenuAction>
                ))}
              </Stack.Toolbar.Menu>
            ) : null}
            <Stack.Toolbar.MenuAction
              icon="cpu.fill"
              onPress={() =>
                withHost("Can't change the model", () => {
                  Keyboard.dismiss();
                  setModelPickerOpen(true);
                })
              }
            >
              Model…
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="pencil.circle.fill"
              onPress={() =>
                withHost("Couldn't rename", () =>
                  Alert.prompt(
                    "Rename Chat",
                    undefined,
                    (entered) => {
                      const trimmed = entered?.trim();

                      if (trimmed === undefined || trimmed === "") return;
                      void session
                        .update({ name: trimmed })
                        .then(() => chat.reloadInfo())
                        .catch(report("Couldn't rename"));
                    },
                    "plain-text",
                    name,
                  ),
                )
              }
            >
              Rename Chat…
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon={info?.pinned === true ? "pin.slash" : "pin"}
              onPress={() =>
                withHost(info?.pinned === true ? "Couldn't unpin" : "Couldn't pin", () => {
                  void session
                    .update({ pinned: info?.pinned !== true })
                    .then(() => chat.reloadInfo())
                    .catch(report(info?.pinned === true ? "Couldn't unpin" : "Couldn't pin"));
                })
              }
            >
              {info?.pinned === true ? "Unpin Chat" : "Pin Chat"}
            </Stack.Toolbar.MenuAction>
            {openOnMacMenuAction(mac, () => ({ session: sessionId }))}
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.MenuAction
            icon="trash.fill"
            destructive
            onPress={() =>
              withHost("Couldn't delete", () =>
                Alert.alert("Delete Chat", "This can't be undone.", [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Delete Chat",
                    style: "destructive",
                    onPress: () => {
                      void session
                        .remove()
                        .then((outcome) => {
                          if (outcome.kind === "removed") {
                            dropTranscripts(store.records, sessionId);
                            router.back();
                          } else {
                            toast.error(
                              "Couldn't delete",
                              outcome.kind === "busy"
                                ? "Stop the conversation first."
                                : "Its subagent conversations are still here.",
                            );
                          }
                        })
                        .catch(report("Couldn't delete"));
                    },
                  },
                ]),
              )
            }
          >
            Delete Chat
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    </>
  );

  if (chat.state !== undefined) {
    return (
      <>
        {header}
        <ModelPickerSheet
          client={client}
          open={modelPickerOpen}
          onClose={() => setModelPickerOpen(false)}
          selectedModel={chat.selectedModel}
          selectingModel={chat.selectingModel}
          modelError={chat.modelError}
          onSelect={chat.selectModel}
        />
        <ChatScreen
          {...chat}
          state={chat.state}
          mark={mark}
          title={name}
          sessionId={sessionId}
          workspace={info?.workspace}
          head={head ?? "main"}
          onSend={chat.send}
          onStop={() => {
            haptic("medium");
            void chat.stop();
          }}
          question={question}
          onAnswer={answer}
          queued={queued}
          onOpenParent={parentId === null ? undefined : () => router.dismissTo(`/chat/${parentId}`)}
          onReport={chat.report}
          onChooseHead={setHead}
          delegateNames={delegateNames}
          subagents={childSessions ?? []}
          changes={review}
          parent={parent}
        />
      </>
    );
  }

  return (
    <html.div style={[styles.screen, styles.below(headerHeight)]}>
      <UnloadedChat away={chat.away} loadError={chat.loadError} />
    </html.div>
  );
}

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
  below: (top: number) => ({ paddingTop: top + space.slot }),
});

function chipState(mark: TaskState): State | undefined {
  switch (mark) {
    case "working":
    case "background":
      return "working";
    case "retrying":
      return "retrying";
    case "waiting":
      return "needsYou";
    case "failed":
      return "failed";
    case "done":
      return undefined;
  }
}

function subagentIcon(mark: TaskState): SFSymbol {
  switch (mark) {
    case "working":
    case "retrying":
    case "background":
      return "ellipsis.circle.fill";
    case "waiting":
      return "hand.raised.circle.fill";
    case "failed":
      return "exclamationmark.circle.fill";
    case "done":
      return "checkmark.circle.fill";
  }
}
