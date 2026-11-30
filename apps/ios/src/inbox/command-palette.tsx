import { useState } from "react";
import type { ReactNode } from "react";
import { Keyboard, Modal, Pressable, ScrollView, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import {
  controls,
  list,
  radii,
  spacing,
  textStyles,
  tokens,
  typography,
  useTheme,
} from "../ui/theme.ts";
import { SessionGlyph } from "./session-row.tsx";
import { needsAttention, inProgress } from "./sessions.ts";

const SHOWN_CHATS = 5;

export interface PaletteCommand {
  readonly key: string;
  readonly label: string;
  readonly icon: SFSymbol;
  readonly detail?: string;
  readonly run: () => void;
}

/** Pull-down palette: chats by name, then commands, filtered by one query. */
export function CommandPalette({
  open,
  sessions,
  commands,
  onOpenChat,
  onClose,
}: {
  open: boolean;
  sessions: readonly SessionInfo[];
  commands: readonly PaletteCommand[];
  onOpenChat: (session: SessionInfo) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const chats = (
    needle === ""
      ? sessions.filter((session) => needsAttention(session) || inProgress(session))
      : sessions.filter((session) => (session.name ?? "").toLowerCase().includes(needle))
  ).slice(0, SHOWN_CHATS);

  const matched = commands.filter(
    (command) => needle === "" || command.label.toLowerCase().includes(needle),
  );

  const close = () => {
    Keyboard.dismiss();
    setQuery("");
    onClose();
  };

  const choose = (run: () => void) => {
    close();
    run();
  };

  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={close}>
      {open ? (
        <View style={{ flex: 1 }}>
          <Animated.View
            entering={FadeIn.duration(160)}
            exiting={FadeOut.duration(120)}
            style={{ position: "absolute", inset: 0, backgroundColor: theme.scrim }}
          >
            <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={close} />
          </Animated.View>
          <Animated.View
            entering={FadeInDown.springify().damping(22).stiffness(260)}
            exiting={FadeOut.duration(120)}
            style={{
              marginTop: insets.top + spacing.sm,
              marginHorizontal: list.groupMargin - spacing.xs,
            }}
          >
            <View style={[card, { backgroundColor: theme.surface }]}>
              <html.div style={styles.searchRow}>
                <html.div style={styles.field}>
                  <SymbolView
                    name="magnifyingglass"
                    size={controls.iconSm}
                    tintColor={theme.muted}
                  />
                  <TextInput
                    autoFocus
                    value={query}
                    onChangeText={setQuery}
                    placeholder="Search chats and commands"
                    placeholderTextColor={theme.muted}
                    returnKeyType="search"
                    autoCorrect={false}
                    style={[input, { color: theme.foreground }]}
                    accessibilityLabel="Search chats and commands"
                    onSubmitEditing={() => {
                      const first = chats[0];

                      if (first !== undefined) choose(() => onOpenChat(first));
                      else if (matched[0] !== undefined) choose(matched[0].run);
                    }}
                  />
                </html.div>
                <Pressable accessibilityRole="button" onPress={close} hitSlop={spacing.sm}>
                  <html.span style={[textStyles.body, styles.cancel]}>Cancel</html.span>
                </Pressable>
              </html.div>
              <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 420 }}>
                {chats.length > 0 ? (
                  <>
                    <html.h2 style={[textStyles.label, styles.section]}>Chats</html.h2>
                    {chats.map((session) => (
                      <Row
                        key={session.id}
                        leading={<SessionGlyph session={session} />}
                        label={session.name || "New chat"}
                        onPress={() => choose(() => onOpenChat(session))}
                      />
                    ))}
                  </>
                ) : null}
                {matched.length > 0 ? (
                  <>
                    <html.h2 style={[textStyles.label, styles.section]}>Commands</html.h2>
                    {matched.map((command) => (
                      <Row
                        key={command.key}
                        leading={
                          <SymbolView
                            name={command.icon}
                            type="hierarchical"
                            size={list.glyph}
                            tintColor={theme.foreground}
                          />
                        }
                        label={command.label}
                        detail={command.detail}
                        onPress={() => choose(command.run)}
                      />
                    ))}
                  </>
                ) : null}
                {chats.length === 0 && matched.length === 0 ? (
                  <html.p style={[textStyles.secondary, styles.empty]}>No matches</html.p>
                ) : null}
              </ScrollView>
            </View>
          </Animated.View>
        </View>
      ) : null}
    </Modal>
  );
}

function Row({
  leading,
  label,
  detail,
  onPress,
}: {
  leading: ReactNode;
  label: string;
  detail?: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      {({ pressed }) => (
        <html.div style={[styles.row, pressed && styles.pressed]}>
          <html.div style={styles.leading}>{leading}</html.div>
          <html.span style={[textStyles.body, styles.label]}>{label}</html.span>
          {detail === undefined ? null : (
            <html.span style={[textStyles.caption, styles.detail]}>{detail}</html.span>
          )}
        </html.div>
      )}
    </Pressable>
  );
}

const card = {
  borderRadius: radii.sheet,
  borderCurve: "continuous",
  overflow: "hidden",
  paddingBottom: spacing.sm,
  boxShadow: "0 12px 40px rgba(0,0,0,0.18)",
} as const;

const input = {
  flex: 1,
  fontSize: typography.body.fontSize,
  paddingVertical: 0,
} as const;

const styles = css.create({
  searchRow: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
  },
  field: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    gap: spacing.sm,
    height: controls.touchTarget,
    paddingInline: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: tokens.fill,
  },
  cancel: { color: tokens.foreground },
  section: {
    margin: 0,
    paddingInline: list.groupInset + spacing.xs,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    color: tokens.muted,
    textAlign: "start",
  },
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: list.leadingGap,
    minHeight: controls.touchTarget,
    marginInline: spacing.sm,
    paddingInline: spacing.sm,
    borderRadius: radii.control,
  },
  pressed: { backgroundColor: tokens.fill },
  leading: {
    display: "flex",
    width: list.glyph,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { flexGrow: 1, flexShrink: 1, lineClamp: 1, textAlign: "start" },
  detail: { flexShrink: 0, color: tokens.muted },
  empty: { margin: 0, padding: spacing.lg, textAlign: "center", color: tokens.muted },
});
