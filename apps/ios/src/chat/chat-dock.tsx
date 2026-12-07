import { use } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { sessionMark, taskEnded } from "@nyte-ai/plugin/client/presentation";
import type { HeadView } from "@nyte-ai/sdk/client";
import { Composer } from "../composer/composer.tsx";
import { useHost } from "../computers/host-context.tsx";
import { useJobs } from "../computers/live.ts";
import { useSecondClock } from "../computers/second-clock.ts";
import { updatedLabel } from "../inbox/sessions.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { Bar, DockColumn } from "../ui/layout.tsx";
import { StatusLine } from "../ui/status-line.tsx";
import { sizes, useTheme } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { AgentsPill } from "./agents-pill.tsx";
import { ChatModelChip } from "./chat-model-chip.tsx";
import { useScrollerContext } from "./message-scroller.tsx";
import { SubagentBar } from "./subagent-bar.tsx";
import { runningTerminals, TerminalsPill } from "./terminals-pill.tsx";
import { MAIN_HEAD } from "./use-chat-view.ts";

const DOCK = { position: "absolute", width: "100%", bottom: 0, zIndex: 1 } as const;

/**
 * What floats at the bottom of a chat and rides the keyboard: the agents and terminals pills and
 * jump to latest, the host's status while it isn't live, and the composer, or a subagent's bar. The
 * measured part is the transcript's bottom inset. The pills' row counts while it shows; jump to
 * latest alone floats over the transcript, so it never moves the end.
 *
 * The chat sits inside a section, so its safe area already ends above the tray, and the dock rides
 * the keyboard from there.
 */
export function ChatDock({ view }: { view: HeadView }) {
  const bottomInset = useSafeAreaInsets().bottom;
  const { dockRef, onDockLayout, away } = useScrollerContext();
  const active = useActiveChat();
  const parent = active.parent;
  const jobs = useJobs(useHost().client, active.row?.workspace);
  const terminals = runningTerminals(jobs, active.session);
  const pills =
    terminals.length > 0 || active.children.some((child) => !taskEnded(sessionMark(child)));

  const controls =
    pills || away ? (
      <Bar>
        <AgentsPill />
        <TerminalsPill terminals={terminals} />
        <html.div style={styles.spacer} />
        <JumpToLatest />
      </Bar>
    ) : null;

  return (
    <KeyboardStickyView style={DOCK} offset={{ opened: bottomInset }}>
      <DockColumn>
        {pills ? null : controls}
        <View ref={dockRef} onLayout={onDockLayout}>
          {pills ? controls : null}
          <ChatStatusLine />
          {parent === undefined ? (
            <ChatComposer view={view} />
          ) : (
            <SubagentBar
              running={view.execution.kind !== "idle"}
              stopping={active.chat.stopping}
              onStop={active.actions.stop}
              onOpenParent={() => router.dismissTo(`/chat/${parent.id}`)}
            />
          )}
        </View>
      </DockColumn>
    </KeyboardStickyView>
  );
}

function JumpToLatest() {
  const theme = useTheme();
  const scroller = useScrollerContext();
  const asking = useActiveChat().question !== undefined;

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

function ChatStatusLine() {
  const client = useHost().client;
  const active = useActiveChat();
  const savedAt = active.chat.savedAt;
  const now = useSecondClock(savedAt !== undefined);

  return (
    <StatusLine
      copy={active.host.copy}
      updated={savedAt === undefined ? undefined : updatedLabel(savedAt, now)}
      onPress={() => {
        if (active.host.copy.action === "retry") {
          client.retry();

          return;
        }

        router.push("/settings");
      }}
    />
  );
}

function ChatComposer({ view }: { view: HeadView }) {
  const active = useActiveChat();
  const scroller = useScrollerContext();
  const execution = view.execution;
  const running = execution.kind !== "idle";
  const failed = execution.kind === "idle" && execution.lastRun?.end.kind === "failed";

  return (
    <Composer
      target={{
        kind: "session",
        sessionId: active.session,
        head: active.head ?? MAIN_HEAD,
        heads: active.row?.heads.map((head) => head.name) ?? [],
        workspace: active.row?.workspace,
        catalog: view.catalog,
        running,
        stopping: active.chat.stopping,
        error: active.send.error,
        onSend: async (content, delivery) => {
          const outcome = await active.send.send(content, delivery);

          if (outcome.kind === "taken" && scroller.away) scroller.scrollToEnd();

          return outcome;
        },
        onStop: active.actions.stop,
        onChooseHead: active.chooseHead,
      }}
      placeholder={composerPlaceholder({ asking: active.question !== undefined, failed })}
      options={<ChatModelChip view={view} />}
    />
  );
}

function composerPlaceholder({ asking, failed }: { asking: boolean; failed: boolean }): string {
  if (failed && !asking) return "Reply to retry";

  return "Reply to agent…";
}

const styles = css.create({
  spacer: { flexGrow: 1 },
});
