import { useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { Host, RNHostView } from "@expo/ui";
import { BottomSheet, Group } from "@expo/ui/swift-ui";
import {
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
} from "@expo/ui/swift-ui/modifiers";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Row, rowHeights } from "../ui/row.tsx";
import { runStateTones, StatusGlyph } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/status-glyph.tsx";
import { sizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import type { PaletteCommand } from "./palette-commands.ts";
import { SearchField } from "./search-field.tsx";
import { sessionState, unsettled } from "./sessions.ts";

const SHOWN_CHATS = 5;

const STATE_LABELS: Record<RunState, string> = {
  needsYou: "Needs you",
  working: "Working",
  retrying: "Retrying",
  failed: "Failed",
  finished: "Finished",
  neutral: "New",
  stale: "Last seen",
};

interface PaletteMatches {
  readonly chats: readonly SessionInfo[];
  readonly commands: readonly PaletteCommand[];
}

/**
 * The pull-down command palette: one field that finds chats by name, then commands. With nothing
 * typed it lists the active chats. A choice runs once the sheet has closed.
 */
export function CommandPalette({
  open,
  sessions,
  commands,
  onClose,
}: {
  open: boolean;
  sessions: readonly SessionInfo[];
  commands: readonly PaletteCommand[];
  onClose: () => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const afterClose = useRef<() => void>(undefined);
  const matches = findMatches(query, sessions, commands);

  const close = () => {
    Keyboard.dismiss();
    onClose();
  };

  const choose = (run: () => void) => {
    afterClose.current = run;
    close();
  };

  const openChat = (session: SessionInfo) => choose(() => router.push(`/chat/${session.id}`));

  const chooseFirst = () => {
    const chat = matches.chats[0];
    const command = matches.commands[0];

    if (chat !== undefined) openChat(chat);
    else if (command !== undefined) choose(command.run);
  };

  return (
    <Host style={layout.anchor} pointerEvents="none">
      <BottomSheet
        isPresented={open}
        onIsPresentedChange={(presented) => {
          if (!presented) close();
        }}
        onDismiss={() => {
          const run = afterClose.current;
          afterClose.current = undefined;
          setQuery("");
          run?.();
        }}
      >
        <Group
          modifiers={[
            presentationDetents(["large"]),
            presentationDragIndicator("visible"),
            presentationBackground(theme.elevated),
          ]}
        >
          <RNHostView>
            <SafeAreaProvider>
              <View style={[layout.fill, { backgroundColor: theme.elevated }]}>
                <PaletteSearch
                  query={query}
                  onChange={setQuery}
                  onSubmit={chooseFirst}
                  onCancel={close}
                />
                <ScrollView
                  style={layout.fill}
                  keyboardShouldPersistTaps="handled"
                  automaticallyAdjustKeyboardInsets
                >
                  <PaletteResults matches={matches} onOpenChat={openChat} onRun={choose} />
                </ScrollView>
              </View>
            </SafeAreaProvider>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  );
}

function PaletteSearch({
  query,
  onChange,
  onSubmit,
  onCancel,
}: {
  query: string;
  onChange: (query: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <Inset>
      <html.div style={styles.search}>
        <SearchField
          autoFocus
          value={query}
          onChangeText={onChange}
          placeholder="Search chats and commands"
          onSubmit={onSubmit}
        />
        <Pressable accessibilityRole="button" onPress={onCancel}>
          <html.div style={styles.cancel}>
            <html.span style={[textStyles.rowLabel, textTones.link]}>Cancel</html.span>
          </html.div>
        </Pressable>
      </html.div>
    </Inset>
  );
}

function PaletteResults({
  matches,
  onOpenChat,
  onRun,
}: {
  matches: PaletteMatches;
  onOpenChat: (session: SessionInfo) => void;
  onRun: (run: () => void) => void;
}) {
  if (matches.chats.length === 0 && matches.commands.length === 0) {
    return (
      <html.div style={styles.empty}>
        <html.p style={[textStyles.content, textTones.secondaryLabel, styles.emptyText]}>
          No matches
        </html.p>
      </html.div>
    );
  }

  return (
    <>
      {matches.chats.length === 0 ? null : <PaletteHeader title="Chats" />}
      {matches.chats.map((session) => (
        <ChatChoice key={session.id} session={session} onPress={() => onOpenChat(session)} />
      ))}
      {matches.commands.length === 0 ? null : <PaletteHeader title="Commands" />}
      {matches.commands.map((command) => (
        <Row
          key={command.key}
          lane="menu"
          height="compact"
          accessibilityLabel={command.label}
          leading={<Glyph name={command.icon} tone="label" />}
          title={command.label}
          meta={
            command.kind === undefined ? undefined : (
              <html.span style={textStyles.meta}>{command.kind}</html.span>
            )
          }
          onPress={() => onRun(command.run)}
        />
      ))}
    </>
  );
}

function ChatChoice({ session, onPress }: { session: SessionInfo; onPress: () => void }) {
  const state = sessionState(session);
  const name = session.name === null || session.name === "" ? "New chat" : session.name;

  return (
    <Row
      lane="menu"
      height="compact"
      accessibilityLabel={`${name}, ${STATE_LABELS[state]}`}
      leading={<StatusGlyph status={state} size="activity" />}
      title={name}
      meta={
        <html.span style={[textStyles.meta, textTones[runStateTones[state]]]}>
          {STATE_LABELS[state]}
        </html.span>
      }
      onPress={onPress}
    />
  );
}

function PaletteHeader({ title }: { title: string }) {
  return (
    <Inset start="sheet" end="sheet">
      <html.h2 style={[textStyles.meta, styles.header]}>{title}</html.h2>
    </Inset>
  );
}

function findMatches(
  query: string,
  sessions: readonly SessionInfo[],
  commands: readonly PaletteCommand[],
): PaletteMatches {
  const needle = query.trim().toLowerCase();

  if (needle === "") return { chats: sessions.filter(unsettled).slice(0, SHOWN_CHATS), commands };

  return {
    chats: sessions
      .filter((session) => (session.name ?? "").toLowerCase().includes(needle))
      .slice(0, SHOWN_CHATS),
    commands: commands.filter((command) => command.label.toLowerCase().includes(needle)),
  };
}

const layout = StyleSheet.create({
  anchor: { position: "absolute" },
  fill: { flex: 1 },
});

const styles = css.create({
  search: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    paddingTop: space.turn,
    paddingBottom: space.control,
  },
  cancel: { display: "flex", justifyContent: "center", minHeight: sizes.target },
  header: { margin: 0, paddingTop: space.slot, paddingBottom: space.tight, textAlign: "start" },
  empty: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: rowHeights.detail,
  },
  emptyText: { margin: 0, textAlign: "center" },
});
