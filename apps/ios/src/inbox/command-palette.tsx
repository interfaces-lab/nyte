import { useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Host, RNHostView } from "@expo/ui";
import { BottomSheet, Group } from "@expo/ui/swift-ui";
import {
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { Glyph } from "../ui/glyph.tsx";
import { runStateTones, StatusGlyph } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/status-glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Row, rowHeights } from "../ui/row.tsx";
import { SearchField } from "./search-field.tsx";
import { useTheme, space, sizes, textStyles, textTones } from "../ui/theme.ts";
import { sessionState } from "./session-row.tsx";
import { unsettled } from "./sessions.ts";

const SHOWN_CHATS = 5;

const stateLabels: Record<RunState, string> = {
  needsYou: "Needs you",
  working: "Working",
  retrying: "Retrying",
  failed: "Failed",
  finished: "Finished",
  neutral: "New",
  stale: "Last seen",
};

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
  const [query, setQuery] = useState("");
  const pending = useRef<() => void>(undefined);
  const needle = query.trim().toLowerCase();

  const chats = (
    needle === ""
      ? sessions.filter(unsettled)
      : sessions.filter((session) => (session.name ?? "").toLowerCase().includes(needle))
  ).slice(0, SHOWN_CHATS);

  const matched = commands.filter(
    (command) => needle === "" || command.label.toLowerCase().includes(needle),
  );

  const close = () => {
    Keyboard.dismiss();
    onClose();
  };

  const choose = (run: () => void) => {
    pending.current = run;
    close();
  };

  return (
    <Host style={sheet.anchor} pointerEvents="none">
      <BottomSheet
        isPresented={open}
        onIsPresentedChange={(presented) => {
          if (!presented) close();
        }}
        onDismiss={() => {
          const run = pending.current;
          pending.current = undefined;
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
              <View style={[sheet.fill, { backgroundColor: theme.elevated }]}>
                <Inset>
                  <html.div style={styles.search}>
                    <SearchField
                      autoFocus
                      value={query}
                      onChangeText={setQuery}
                      placeholder="Search chats and commands"
                      onSubmit={() => {
                        const first = chats[0];

                        if (first !== undefined) choose(() => onOpenChat(first));
                        else if (matched[0] !== undefined) choose(matched[0].run);
                      }}
                    />
                    <Pressable accessibilityRole="button" onPress={close}>
                      <html.div style={styles.cancel}>
                        <html.span style={[textStyles.rowLabel, textTones.link]}>Cancel</html.span>
                      </html.div>
                    </Pressable>
                  </html.div>
                </Inset>
                <ScrollView
                  style={sheet.fill}
                  keyboardShouldPersistTaps="handled"
                  automaticallyAdjustKeyboardInsets
                >
                  <>
                    {chats.length > 0 ? (
                      <>
                        <PaletteHeader title="Chats" />
                        {chats.map((session) => {
                          const state = sessionState(session);
                          const name = session.name || "New chat";

                          return (
                            <Row
                              key={session.id}
                              height="compact"
                              separator={false}
                              accessibilityLabel={name}
                              leading={<StatusGlyph status={state} />}
                              title={name}
                              meta={
                                <html.span
                                  style={[textStyles.meta, textTones[runStateTones[state]]]}
                                >
                                  {stateLabels[state]}
                                </html.span>
                              }
                              onPress={() => choose(() => onOpenChat(session))}
                            />
                          );
                        })}
                      </>
                    ) : null}
                    {matched.length > 0 ? (
                      <>
                        <PaletteHeader title="Commands" />
                        {matched.map((command) => (
                          <Row
                            key={command.key}
                            height="compact"
                            separator={false}
                            accessibilityLabel={command.label}
                            leading={<Glyph name={command.icon} tone="label" />}
                            title={command.label}
                            meta={
                              command.detail === undefined ? undefined : (
                                <html.span style={textStyles.meta}>{command.detail}</html.span>
                              )
                            }
                            onPress={() => choose(command.run)}
                          />
                        ))}
                      </>
                    ) : null}
                  </>
                  {chats.length === 0 && matched.length === 0 ? (
                    <Inset align="center">
                      <html.div style={styles.empty}>
                        <html.p
                          style={[textStyles.content, textTones.secondaryLabel, styles.emptyText]}
                        >
                          No matches
                        </html.p>
                      </html.div>
                    </Inset>
                  ) : null}
                </ScrollView>
              </View>
            </SafeAreaProvider>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  );
}

function PaletteHeader({ title }: { title: string }) {
  return (
    <Inset start="sheet" end="sheet">
      <html.h2 style={[textStyles.meta, styles.header]}>{title}</html.h2>
    </Inset>
  );
}

const sheet = StyleSheet.create({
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
  cancel: {
    display: "flex",
    justifyContent: "center",
    minHeight: sizes.target,
  },
  header: {
    margin: 0,
    paddingTop: space.slot,
    paddingBottom: space.tight,
    textAlign: "start",
  },
  empty: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: rowHeights.detail,
  },
  emptyText: { margin: 0, textAlign: "center" },
});
