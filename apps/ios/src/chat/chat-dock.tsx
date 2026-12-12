import { View } from "react-native";
import { useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { useAsking } from "../answers/ask-cards.tsx";
import { answerFelt, useChatAsks } from "../answers/chat-asks.tsx";
import { Composer } from "../composer/composer.tsx";
import type { Answering } from "../composer/composer-target.ts";
import { BottomFade } from "../ui/bottom-fade.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { KeyboardDock } from "../ui/keyboard.tsx";
import { Bar, DockColumn, useScreenInsets } from "../ui/layout.tsx";
import { useTheme } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { AgentsPill } from "./agents-pill.tsx";
import { ChatModelChip } from "./chat-model-chip.tsx";
import { tasksGoing, useChatTasks, useStopRun } from "./chat-tasks.tsx";
import { useScrollerContext } from "./message-scroller.tsx";
import { SubagentBar } from "./subagent-bar.tsx";
import { TerminalsPill } from "./terminals-pill.tsx";

const DOCK = { position: "absolute", width: "100%", bottom: 0, zIndex: 1 } as const;

/**
 * What floats at the bottom of a chat and rides the keyboard: the agents and terminals pills and
 * jump to latest, and the composer, or a subagent's bar. The measured part is the transcript's
 * bottom inset. The pills' row counts while it shows; jump to latest alone floats over the
 * transcript, so it never moves the end.
 */
export function ChatDock() {
  const focused = useIsFocused();
  const insets = useScreenInsets();
  const { dockRef, onDockLayout, away } = useScrollerContext();
  const active = useActiveChat();
  const pills = tasksGoing(useChatTasks());
  const parent = active.parent;

  const controls =
    pills || away ? (
      <Bar>
        <AgentsPill />
        <TerminalsPill />
        <html.div style={styles.spacer} />
        <JumpToLatest />
      </Bar>
    ) : null;

  return (
    <KeyboardDock style={DOCK} bottomInset={insets.keyboardOffset} enabled={focused}>
      {!pills && controls ? <DockColumn>{controls}</DockColumn> : null}
      <View
        ref={dockRef}
        pointerEvents="box-none"
        style={{ paddingBottom: insets.bottom }}
        onLayout={onDockLayout}
      >
        <BottomFade docked />
        <DockColumn>
          {pills ? controls : null}
          {parent === undefined ? (
            <ChatComposer />
          ) : (
            <SubagentBar chat={active.id} parent={parent.id} run={active.runs.at(-1)} />
          )}
        </DockColumn>
      </View>
    </KeyboardDock>
  );
}

function JumpToLatest() {
  const theme = useTheme();
  const scroller = useScrollerContext();
  const asking = useAsking();

  if (!scroller.away) return null;

  return (
    <GlassButton
      label={asking ? "Answer question" : "Jump to latest"}
      systemImage="arrow.down"
      iconOnly={!asking}
      prominent={asking}
      tint={theme.needsYou}
      onPress={scroller.scrollToEnd}
    />
  );
}

function ChatComposer() {
  const active = useActiveChat();
  const scroller = useScrollerContext();
  const stop = useStopRun();
  const asks = useChatAsks();
  const run = active.activeRun;
  const latest = active.runs.at(-1);
  const failed = run === undefined && latest?.status === "failed";
  const detached = active.host.copy.shown && active.host.copy.glyph !== undefined;
  const connecting = detached && active.host.copy.glyph === "progress";
  const answering = answeringFrom(asks.dock, asks.away);

  return (
    <Composer
      target={{
        kind: "chat",
        chat: active.id,
        folder: active.folder,
        running: run !== undefined,
        stop: run === undefined ? "stop" : stop.control(run),
        inbox: active.snapshot?.inbox,
        onSent: () => {
          if (scroller.away) scroller.scrollToEnd();
        },
        onStop: () => {
          if (run !== undefined) stop.stop(active.id, run);
        },
        answering,
      }}
      placeholder={composerPlaceholder({
        answering: answering !== undefined,
        failed,
        detached,
        connecting,
      })}
      options={answering === undefined ? <ChatModelChip /> : undefined}
    />
  );
}

function answeringFrom(
  dock: QuestionDock | undefined,
  away: string | undefined,
): Answering | undefined {
  if (dock?.ownWords !== true) return undefined;

  return {
    text: dock.document.text,
    last: dock.last,
    blocked: dock.pending || dock.settled || away !== undefined,
    waits: dock.sendWaits,
    change: (text) =>
      dock.changeDocument({ text, selectionStart: text.length, selectionEnd: text.length }),
    submit: () => answerFelt(dock.advance()),
  };
}

function composerPlaceholder({
  answering,
  failed,
  detached,
  connecting,
}: {
  answering: boolean;
  failed: boolean;
  detached: boolean;
  connecting: boolean;
}): string {
  if (connecting) return "Connecting\u2026";
  if (detached) return "Offline";
  if (answering) return "Answer in your own words";
  if (failed) return "Reply to retry";

  return "Reply to agent\u2026";
}

const styles = css.create({
  spacer: { flexGrow: 1 },
});
