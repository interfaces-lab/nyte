import { useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";
import { useIsFocused } from "expo-router";
import { useAsking } from "../answers/ask-cards.tsx";
import { Composer } from "../composer/composer.tsx";
import { GlassSurface } from "../ui/glass.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { KeyboardDock } from "../ui/keyboard.tsx";
import { Bar, DockColumn, OverlayDockSurface, useScreenInsets } from "../ui/layout.tsx";
import { sizes, space } from "../ui/theme.ts";
import { useChatStructure } from "./active-chat.tsx";
import { useActivityLabel } from "./activity-timing.ts";
import { AgentsPill } from "./agents-pill.tsx";
import { ChatModelChip } from "./chat-model-chip.tsx";
import { tasksGoing, useChatTasks, useStopRun } from "./chat-tasks.tsx";
import { useScrollerContext } from "./message-scroller.tsx";
import { openActivity } from "./open-activity.ts";
import { TerminalsPill } from "./terminals-pill.tsx";
import type { WorkRow } from "./transcript-items.ts";
import { WorkLineBody } from "./work-line.tsx";

const DOCK = { position: "absolute", width: "100%", bottom: 0, zIndex: 1 } as const;

const spacer = { flexGrow: 1 } as const;

/** Keeps the composer, active tasks and reading controls above the keyboard. */
export function ChatDock() {
  const focused = useIsFocused();
  const insets = useScreenInsets();
  const { dockRef, onDockLayout, away } = useScrollerContext();
  const pills = tasksGoing(useChatTasks());

  const controls = pills ? (
    <Bar>
      <AgentsPill />
      <TerminalsPill />
      <View style={spacer} />
      <JumpToLatest />
    </Bar>
  ) : null;

  return (
    <KeyboardDock style={DOCK} bottomInset={insets.bottom} enabled={focused}>
      {away ? <ReadingControls pills={pills} /> : null}
      <OverlayDockSurface ref={dockRef} onLayout={onDockLayout}>
        <DockColumn>
          {controls}
          <ChatComposer />
        </DockColumn>
      </OverlayDockSurface>
    </KeyboardDock>
  );
}

function ReadingControls({ pills }: { pills: boolean }) {
  const { dockWork } = useScrollerContext();
  const work = useSyncExternalStore(dockWork.subscribe, dockWork.read);
  const asking = useAsking();
  if (work === undefined || asking) {
    return pills ? null : (
      <View pointerEvents="box-none" style={{ alignItems: "center", marginBottom: space.tight }}>
        <JumpToLatest />
      </View>
    );
  }

  return (
    <DockColumn>
      <Bar justify="between" style={{ flexWrap: "nowrap" }}>
        <WorkPill key={work.id} row={work} />
        {pills ? null : <JumpToLatest />}
      </Bar>
    </DockColumn>
  );
}

function WorkPill({ row }: { row: WorkRow }) {
  const { id } = useChatStructure();
  const lead = useActivityLabel(row.words.lead);
  const words = { tone: row.words.tone, lead, detail: undefined, note: undefined };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={lead}
      accessibilityHint="View activity"
      onPress={() => openActivity(id, row.turn)}
      style={{ flexShrink: 1, maxWidth: sizes.chipMaxWidth }}
    >
      {({ pressed }) => (
        <GlassSurface variant="compact">
          <View style={{ paddingHorizontal: sizes.chipPadding }}>
            <WorkLineBody words={words} pressed={pressed} opens />
          </View>
        </GlassSurface>
      )}
    </Pressable>
  );
}

function JumpToLatest() {
  const scroller = useScrollerContext();
  const asking = useAsking();

  if (!scroller.away) return null;

  return (
    <GlassButton
      label={asking ? "Answer question" : "Jump to latest"}
      systemImage="arrow.down"
      iconOnly={!asking}
      prominent={asking}
      onPress={scroller.scrollToEnd}
    />
  );
}

function ChatComposer() {
  const active = useChatStructure();
  const scroller = useScrollerContext();
  const stop = useStopRun();
  const run = active.activeRun;
  const latest = active.latestRun;
  const failed = run === undefined && latest?.status === "failed";
  const { copy } = active.host;

  return (
    <Composer
      target={{
        kind: "chat",
        chat: active.id,
        title: active.title,
        folder: active.folder,
        running: run !== undefined,
        stop: run === undefined ? "stop" : stop.control(run),
        inbox: active.liveInbox,
        onSent: () => {
          if (scroller.away) scroller.scrollToEnd();
        },
        onStop: () => {
          if (run !== undefined) stop.stop(active.id, run);
        },
      }}
      placeholder={composerPlaceholder({
        failed,
        connection: copy.shown ? copy.label : undefined,
      })}
      options={<ChatModelChip />}
    />
  );
}

function composerPlaceholder({
  failed,
  connection,
}: {
  failed: boolean;
  connection: string | undefined;
}): string {
  if (connection !== undefined) return connection;
  if (failed) return "Reply to retry";

  return "Reply to agent\u2026";
}
