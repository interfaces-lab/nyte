import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Host, Rectangle } from "@expo/ui/swift-ui";
import { foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import { SymbolView } from "expo-symbols";
import {
  Directions,
  GestureDetector,
  GestureHandlerRootView,
  useFlingGesture,
} from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { Easing, withTiming } from "react-native-reanimated";
import type { LayoutAnimation } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { Inset } from "../ui/layout.tsx";
import { rowHeights } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import { LitTile } from "../ui/lit-tile.tsx";
import { ProviderTile } from "../ui/provider-tile.tsx";
import {
  commandPanel,
  iconSizes,
  litTile,
  opacities,
  radii,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  typeScale,
  useTheme,
} from "../ui/theme.ts";
import type { PaletteCommand } from "./palette-commands.ts";
import { sessionState, unsettled } from "./sessions.ts";

const SHOWN_CHATS = 5;

const PLACEHOLDER = "Search chats and commands";

const STATE_LABELS: Record<RunState, string> = {
  needsYou: "Needs you",
  working: "Working",
  retrying: "Retrying",
  failed: "Failed",
  finished: "Finished",
  neutral: "New",
  stale: "Last seen",
};

const QUIET_STATES: ReadonlySet<RunState> = new Set(["finished", "neutral", "stale"]);

const DROP = { offset: 24, timing: { duration: 240, easing: Easing.out(Easing.cubic) } } as const;

function drop(): LayoutAnimation {
  "worklet";

  return {
    initialValues: { transform: [{ translateY: -DROP.offset }] },
    animations: { transform: [{ translateY: withTiming(0, DROP.timing) }] },
  };
}

interface PaletteMatches {
  readonly chats: readonly SessionInfo[];
  readonly commands: readonly PaletteCommand[];
}

/**
 * The pull-down command panel: one field that finds chats by name, then commands, on a panel that
 * drops from the top over the blurred screen. With nothing typed it lists the active chats. The
 * first result is highlighted, since Return opens it. A choice runs once the panel has closed.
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
  const [query, setQuery] = useState("");
  const [room, setRoom] = useState<number>();
  const afterClose = useRef<() => void>(undefined);
  const top = useSafeAreaInsets().top;
  const needle = query.trim().toLowerCase();
  const matches = findMatches(needle, sessions, commands);

  const close = () => {
    Keyboard.dismiss();
    onClose();
  };

  const choose = (run: () => void) => {
    afterClose.current = run;
    close();
  };

  const openChat = (session: SessionInfo) => choose(() => router.navigate(`/chat/${session.id}`));

  const chooseFirst = () => {
    const chat = matches.chats[0];
    const command = matches.commands[0];

    if (chat !== undefined) openChat(chat);
    else if (command !== undefined) choose(command.run);
  };

  const flingUp = useFlingGesture({
    direction: Directions.UP,
    onActivate: () => {
      "worklet";

      scheduleOnRN(close);
    },
  });

  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={close}
      onDismiss={() => {
        const run = afterClose.current;
        afterClose.current = undefined;
        setQuery("");
        run?.();
      }}
    >
      <GestureHandlerRootView style={layout.fill}>
        <Host style={StyleSheet.absoluteFill} pointerEvents="none">
          <Rectangle modifiers={[foregroundStyle({ type: "material", material: "regular" })]} />
        </Host>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={close}
        />
        <KeyboardAvoidingView behavior="padding" style={layout.fill} pointerEvents="box-none">
          <View
            style={[layout.area, { paddingTop: top + space.glyphLabel }]}
            pointerEvents="box-none"
          >
            <View
              style={layout.fill}
              pointerEvents="box-none"
              onLayout={(event) => setRoom(event.nativeEvent.layout.height)}
            >
              <Inset>
                <Animated.View
                  entering={drop}
                  accessibilityViewIsModal
                  onAccessibilityEscape={close}
                >
                  <html.div style={[styles.panel, room !== undefined && styles.room(room)]}>
                    <GestureDetector gesture={flingUp}>
                      <html.div style={styles.header}>
                        <html.div style={styles.grabberRow} aria-hidden>
                          <html.div style={styles.grabber} />
                        </html.div>
                        <PaletteSearch
                          query={query}
                          onChange={setQuery}
                          onSubmit={chooseFirst}
                          onCancel={close}
                        />
                      </html.div>
                    </GestureDetector>
                    <ScrollView style={layout.results} keyboardShouldPersistTaps="handled">
                      <PaletteResults
                        matches={matches}
                        needle={needle}
                        onOpenChat={openChat}
                        onRun={choose}
                      />
                    </ScrollView>
                  </html.div>
                </Animated.View>
              </Inset>
            </View>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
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
  const theme = useTheme();
  const [focused, setFocused] = useState(false);

  return (
    <html.div style={styles.search}>
      <html.div style={[styles.field, focused && styles.focused]}>
        <SymbolView
          name="magnifyingglass"
          size={iconSizes.status}
          tintColor={theme.secondaryLabel}
          weight="semibold"
        />
        <TextInput
          autoFocus
          value={query}
          onChangeText={onChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={PLACEHOLDER}
          placeholderTextColor={theme.tertiaryLabel}
          selectionColor={theme.selectedAccent}
          returnKeyType="search"
          clearButtonMode="while-editing"
          autoCorrect={false}
          accessibilityLabel={PLACEHOLDER}
          onSubmitEditing={onSubmit}
          style={[input.text, { color: theme.label }]}
        />
      </html.div>
      <Pressable accessibilityRole="button" onPress={onCancel}>
        {({ pressed }) => (
          <html.div style={[styles.cancel, pressed && styles.pressed]}>
            <html.span style={[textStyles.cardButton, textTones.link]}>Cancel</html.span>
          </html.div>
        )}
      </Pressable>
    </html.div>
  );
}

function PaletteResults({
  matches,
  needle,
  onOpenChat,
  onRun,
}: {
  matches: PaletteMatches;
  needle: string;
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

  const firstChat = matches.chats[0]?.id;
  const firstCommand = firstChat === undefined ? matches.commands[0]?.key : undefined;

  return (
    <>
      {matches.chats.length === 0 ? null : <PaletteHeader title="Chats" first />}
      {matches.chats.map((session) => (
        <ChatChoice
          key={session.id}
          session={session}
          needle={needle}
          highlighted={session.id === firstChat}
          onPress={() => onOpenChat(session)}
        />
      ))}
      {matches.commands.length === 0 ? null : (
        <PaletteHeader title="Commands" first={matches.chats.length === 0} />
      )}
      {matches.commands.map((command) => (
        <PaletteChoice
          key={command.key}
          accessibilityLabel={command.label}
          leading={<CommandTile command={command} />}
          title={command.label}
          needle={needle}
          highlighted={command.key === firstCommand}
          trailing={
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

function ChatChoice({
  session,
  needle,
  highlighted,
  onPress,
}: {
  session: SessionInfo;
  needle: string;
  highlighted: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const state = sessionState(session);
  const quiet = QUIET_STATES.has(state);
  const name = session.name === null || session.name === "" ? "New chat" : session.name;

  return (
    <PaletteChoice
      accessibilityLabel={`${name}, ${STATE_LABELS[state]}`}
      leading={
        <ProviderTile
          provider={undefined}
          status={state}
          ring={highlighted ? theme.buttonFill : theme.elevated}
        />
      }
      title={name}
      needle={needle}
      highlighted={highlighted}
      trailing={
        <html.span style={[textStyles.stateWord, !quiet && textTones[runStateTones[state]]]}>
          {STATE_LABELS[state]}
        </html.span>
      }
      onPress={onPress}
    />
  );
}

function CommandTile({ command }: { command: PaletteCommand }) {
  return (
    <LitTile tint={command.tint}>
      <SymbolView
        name={command.icon}
        size={litTile.glyph}
        tintColor={litTile.ink}
        weight="semibold"
      />
    </LitTile>
  );
}

function PaletteChoice({
  accessibilityLabel,
  leading,
  title,
  needle,
  highlighted,
  trailing,
  onPress,
}: {
  accessibilityLabel: string;
  leading: ReactNode;
  title: string;
  needle: string;
  highlighted: boolean;
  trailing?: ReactNode;
  onPress: () => void;
}) {
  const emphasised = highlighted && needle === "";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: highlighted }}
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.div
          style={[
            styles.choice,
            highlighted && styles.highlighted,
            pressed && styles.choicePressed,
          ]}
        >
          <html.div style={styles.slot}>{leading}</html.div>
          <html.span
            style={[emphasised ? textStyles.listTitle : textStyles.content, styles.choiceTitle]}
          >
            <BoldMatch text={title} needle={needle} />
          </html.span>
          {trailing}
        </html.div>
      )}
    </Pressable>
  );
}

function BoldMatch({ text, needle }: { text: string; needle: string }) {
  const at = needle === "" ? -1 : text.toLowerCase().indexOf(needle);

  if (at < 0) return text;

  const end = at + needle.length;

  return (
    <>
      {text.slice(0, at)}
      <html.span style={styles.match}>{text.slice(at, end)}</html.span>
      {text.slice(end)}
    </>
  );
}

function PaletteHeader({ title, first }: { title: string; first: boolean }) {
  return (
    <html.h2 style={[textStyles.sectionLabel, styles.sectionHeader, !first && styles.laterHeader]}>
      {title}
    </html.h2>
  );
}

function findMatches(
  needle: string,
  sessions: readonly SessionInfo[],
  commands: readonly PaletteCommand[],
): PaletteMatches {
  if (needle === "") return { chats: sessions.filter(unsettled).slice(0, SHOWN_CHATS), commands };

  return {
    chats: sessions
      .filter((session) => (session.name ?? "").toLowerCase().includes(needle))
      .slice(0, SHOWN_CHATS),
    commands: commands.filter((command) => command.label.toLowerCase().includes(needle)),
  };
}

const layout = StyleSheet.create({
  fill: { flex: 1 },
  area: { flex: 1, paddingBottom: space.slot },
  results: { flexGrow: 0, flexShrink: 1 },
});

const input = StyleSheet.create({
  text: {
    flex: 1,
    fontSize: typeScale.content.fontSize,
    paddingVertical: 0,
  },
});

const TEXT_START = commandPanel.inset * 2 + commandPanel.slot;

const styles = css.create({
  panel: {
    display: "flex",
    flexDirection: "column",
    paddingTop: space.control,
    paddingInline: commandPanel.inset,
    paddingBottom: space.slot,
    borderRadius: commandPanel.radius,
    borderCurve: "continuous",
    backgroundColor: tokens.elevated,
    boxShadow: tokens.elevatedShadow,
  },
  room: (height: number) => ({ maxHeight: height }),
  header: { display: "flex", flexDirection: "column" },
  grabberRow: {
    display: "flex",
    alignItems: "center",
    paddingBottom: space.control,
  },
  grabber: {
    width: commandPanel.grabberWidth,
    height: commandPanel.grabberHeight,
    borderRadius: radii.capsule,
    backgroundColor: tokens.grabber,
  },
  search: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: commandPanel.inset,
    paddingInline: space.tight,
    paddingBottom: space.control,
  },
  field: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space.control,
    minHeight: sizes.target,
    paddingInlineStart: sizes.chipPadding,
    paddingInlineEnd: commandPanel.inset,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    backgroundColor: tokens.buttonFill,
  },
  focused: { boxShadow: tokens.focusShadow },
  cancel: {
    display: "flex",
    justifyContent: "center",
    minHeight: sizes.target,
    paddingInline: space.tight,
  },
  pressed: { opacity: opacities.pressed },
  sectionHeader: {
    margin: 0,
    paddingBlock: space.tight,
    paddingInlineStart: TEXT_START,
    paddingInlineEnd: commandPanel.inset,
    textAlign: "start",
  },
  laterHeader: { paddingTop: commandPanel.inset },
  choice: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: commandPanel.inset,
    minHeight: rowHeights.compact,
    paddingInline: commandPanel.inset,
    borderRadius: commandPanel.rowRadius,
    borderCurve: "continuous",
  },
  highlighted: { backgroundColor: tokens.buttonFill },
  choicePressed: { backgroundColor: tokens.translucentCard },
  slot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: commandPanel.slot,
    minHeight: commandPanel.slot,
  },
  choiceTitle: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  match: { fontWeight: 600 },
  empty: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: rowHeights.detail,
  },
  emptyText: { margin: 0, textAlign: "center" },
});
