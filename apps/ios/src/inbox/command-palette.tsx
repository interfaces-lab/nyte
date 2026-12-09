import { useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import {
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type { TextInputInstance } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import type { LegendListRef } from "@legendapp/list/react-native";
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
import Animated, { Easing, useReducedMotion, withTiming } from "react-native-reanimated";
import type { LayoutAnimation } from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { Inset, LayoutModalBoundary } from "../ui/layout.tsx";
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
import { paletteItems } from "./palette-commands.ts";
import type { PaletteCommand, PaletteItem } from "./palette-commands.ts";
import { useInbox } from "./inbox-data.ts";
import { useInboxSearch } from "./inbox-search.ts";
import { rowStatus, sessionState } from "./sessions.ts";
import { sessionProvider } from "./session-provider.ts";

const PLACEHOLDER = "Search chats and commands";

const QUIET_STATES: ReadonlySet<RunState> = new Set(["finished", "neutral", "stale"]);

const DROP = { offset: 24, timing: { duration: 240, easing: Easing.out(Easing.cubic) } } as const;

function drop(): LayoutAnimation {
  "worklet";

  return {
    initialValues: { transform: [{ translateY: -DROP.offset }] },
    animations: { transform: [{ translateY: withTiming(0, DROP.timing) }] },
  };
}

type PaletteSelection = Exclude<PaletteItem, { kind: "header" }>;

/** Native command search. Selected actions run only after the presentation has dismissed. */
export function CommandPalette({
  open,
  sessions,
  commands,
  staleSince,
  onClose,
}: {
  open: boolean;
  sessions: readonly SessionInfo[];
  commands: readonly PaletteCommand[];
  staleSince: number | undefined;
  onClose: () => void;
}) {
  const [closing, setClosing] = useState(false);
  const searchInput = useRef<TextInputInstance>(null);
  const closingIntent = useRef(false);
  const afterClose = useRef<() => void>(undefined);

  const dismiss = (run?: () => void) => {
    if (!open || closingIntent.current) return;
    closingIntent.current = true;
    afterClose.current = run;
    setClosing(true);
    Keyboard.dismiss();
    onClose();
  };
  const close = () => dismiss();
  const choose = (run: () => void) => dismiss(run);
  const complete = () => {
    const run = afterClose.current;
    afterClose.current = undefined;
    closingIntent.current = false;
    setClosing(false);
    run?.();
  };

  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onShow={() => {
        if (open && !closingIntent.current) searchInput.current?.focus();
      }}
      onRequestClose={close}
      onDismiss={complete}
    >
      <LayoutModalBoundary>
        <SafeAreaProvider>
          {open || closing ? (
            <PaletteContent
              searchInput={searchInput}
              open={open}
              closing={closing}
              sessions={sessions}
              commands={commands}
              staleSince={staleSince}
              onClose={close}
              onChoose={choose}
            />
          ) : null}
        </SafeAreaProvider>
      </LayoutModalBoundary>
    </Modal>
  );
}

function PaletteContent({
  searchInput,
  open,
  closing,
  sessions,
  commands,
  staleSince,
  onClose,
  onChoose,
}: {
  searchInput: RefObject<TextInputInstance | null>;
  open: boolean;
  closing: boolean;
  sessions: readonly SessionInfo[];
  commands: readonly PaletteCommand[];
  staleSince: number | undefined;
  onClose: () => void;
  onChoose: (run: () => void) => void;
}) {
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<string>();
  const [room, setRoom] = useState<number>();
  const [headerHeight, setHeaderHeight] = useState(
    commandPanel.grabberHeight + space.control + sizes.target + space.control,
  );
  const results = useRef<LegendListRef | null>(null);
  const reduced = useReducedMotion();
  const search = useInboxSearch();
  const inbox = useInbox({ search: search.query, project: undefined, show: "all" });
  const insets = useSafeAreaInsets();
  const viewport = useWindowDimensions();
  const needle = query.trim().toLowerCase();
  const debouncing = needle !== search.query.trim().toLowerCase();
  const unavailable =
    inbox.status.kind === "offline" ||
    inbox.status.kind === "away" ||
    inbox.status.kind === "blocked";
  const paging = needle === "" || unavailable ? "complete" : debouncing ? "loading" : inbox.paging;
  const items = paletteItems({
    query,
    sessions: needle === "" ? sessions : inbox.sessions,
    commands,
    paging,
  });
  const choices = items.filter((item) => item.kind !== "header");
  const selected = choices.find((item) => item.key === selection) ?? choices[0];
  const shownStaleSince = needle === "" ? staleSince : inbox.staleSince;
  const choiceHeight = Math.max(
    rowHeights.compact,
    typeScale.body.lineHeight * viewport.fontScale + space.control * 2,
  );
  const naturalHeight =
    items.length === 0
      ? rowHeights.detail
      : items.reduce(
          (height, item) =>
            height +
            (item.kind === "header"
              ? typeScale.sectionLabel.lineHeight * viewport.fontScale +
                space.tight * 2 +
                (item.first ? 0 : commandPanel.inset - space.tight)
              : choiceHeight),
          0,
        );
  const available =
    room ??
    Math.max(0, viewport.height - insets.top - insets.bottom - space.glyphLabel - space.slot);
  const height = Math.min(available, headerHeight + naturalHeight + space.control + space.slot);

  const chooseItem = (item: PaletteSelection) => {
    if (!open || closing) return;
    switch (item.kind) {
      case "chat":
        onChoose(() => router.navigate(`/chat/${item.session.id}`));
        return;
      case "command":
        onChoose(item.command.run);
        return;
      case "more":
        if (!item.loading) {
          setSelection(items.findLast((entry) => entry.kind === "chat")?.key);
          inbox.showMore();
        }
        return;
      default: {
        const exhaustive: never = item;
        return exhaustive;
      }
    }
  };
  const chooseSelected = () => {
    if (selected !== undefined) chooseItem(selected);
  };
  const moveSelection = (by: number) => {
    if (!open || closing || choices.length === 0) return;
    const at = choices.findIndex((item) => item.key === selected?.key);
    const next = choices[Math.min(Math.max(at + by, 0), choices.length - 1)];
    if (next === undefined || next.key === selected?.key) return;
    setSelection(next.key);
    void results.current?.scrollToKey({ key: next.key, animated: false, viewPosition: 0.5 });
  };
  const typeQuery = (value: string) => {
    setQuery(value);
    search.type(value);
    setSelection(undefined);
    void results.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const keyboardOwner = open || closing;
  useKeyCommand("palettePrevious", open && !closing ? () => moveSelection(-1) : undefined);
  useKeyCommand("paletteNext", open && !closing ? () => moveSelection(1) : undefined);
  useKeyCommand("stop", keyboardOwner ? onClose : undefined);
  useKeyCommand("back", keyboardOwner ? onClose : undefined);
  useKeyCommand("palette", keyboardOwner ? onClose : undefined);
  useKeyCommand("send", keyboardOwner ? chooseSelected : undefined);
  useKeyCommand(
    "newAgent",
    keyboardOwner
      ? () => {
          const command = commands.find((item) => item.key === "new");
          if (command !== undefined && open && !closing) onChoose(command.run);
        }
      : undefined,
  );

  const flingUp = useFlingGesture({
    direction: Directions.UP,
    enabled: open && !closing,
    onActivate: () => {
      "worklet";
      scheduleOnRN(onClose);
    },
  });

  return (
    <GestureHandlerRootView style={layout.fill}>
      <Host style={StyleSheet.absoluteFill} pointerEvents="none" ignoreSafeArea="all">
        <Rectangle modifiers={[foregroundStyle({ type: "material", material: "regular" })]} />
      </Host>
      <Pressable
        style={StyleSheet.absoluteFill}
        accessibilityRole="button"
        accessibilityLabel="Close"
        onPress={onClose}
      />
      <KeyboardAvoidingView behavior="padding" style={layout.fill} pointerEvents="box-none">
        <View
          style={[
            layout.area,
            {
              paddingTop: insets.top + space.glyphLabel,
              paddingBottom: insets.bottom + space.slot,
            },
          ]}
          pointerEvents="box-none"
        >
          <View
            style={layout.fill}
            pointerEvents="box-none"
            onLayout={(event) => setRoom(event.nativeEvent.layout.height)}
          >
            <Inset>
              <Animated.View
                entering={reduced ? undefined : drop}
                accessibilityViewIsModal
                onAccessibilityEscape={onClose}
              >
                <html.div style={[styles.panel, styles.room(height)]}>
                  <View onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}>
                    <GestureDetector gesture={flingUp}>
                      <html.div style={styles.header}>
                        <html.div style={styles.grabberRow} aria-hidden>
                          <html.div style={styles.grabber} />
                        </html.div>
                        <PaletteSearch
                          searchInput={searchInput}
                          query={query}
                          onChange={typeQuery}
                          onSubmit={chooseSelected}
                          onCancel={onClose}
                          closing={closing}
                        />
                        {inbox.copy.shown ? (
                          <html.p style={[textStyles.meta, styles.connection]}>
                            {[inbox.copy.title, inbox.updated]
                              .filter((part) => part !== undefined)
                              .join(" · ")}
                          </html.p>
                        ) : null}
                      </html.div>
                    </GestureDetector>
                  </View>
                  <PaletteResults
                    items={items}
                    needle={needle}
                    selected={selected?.key}
                    staleSince={shownStaleSince}
                    onChoose={chooseItem}
                    results={results}
                  />
                </html.div>
              </Animated.View>
            </Inset>
          </View>
        </View>
      </KeyboardAvoidingView>
    </GestureHandlerRootView>
  );
}

function PaletteSearch({
  searchInput,
  query,
  onChange,
  onSubmit,
  onCancel,
  closing,
}: {
  searchInput: RefObject<TextInputInstance | null>;
  query: string;
  onChange: (query: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  closing: boolean;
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
          ref={searchInput}
          editable={!closing}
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
          autoCapitalize="none"
          spellCheck={false}
          submitBehavior="submit"
          accessibilityLabel={PLACEHOLDER}
          onSubmitEditing={onSubmit}
          style={[input.text, { color: theme.label }]}
        />
      </html.div>
      <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={onCancel}>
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
  items,
  needle,
  selected,
  staleSince,
  onChoose,
  results,
}: {
  items: readonly PaletteItem[];
  needle: string;
  selected: string | undefined;
  staleSince: number | undefined;
  onChoose: (item: PaletteSelection) => void;
  results: RefObject<LegendListRef | null>;
}) {
  const theme = useTheme();

  return (
    <LegendList
      ref={results}
      data={items}
      keyExtractor={(item) => item.key}
      getItemType={(item) => item.kind}
      estimatedItemSize={rowHeights.compact}
      recycleItems
      extraData={{ needle, selected, staleSince }}
      style={layout.results}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Search results"
      renderItem={({ item }) => {
        switch (item.kind) {
          case "header":
            return <PaletteHeader title={item.title} first={item.first} />;
          case "chat":
            return (
              <ChatChoice
                session={item.session}
                needle={needle}
                highlighted={item.key === selected}
                staleSince={staleSince}
                onPress={() => onChoose(item)}
              />
            );
          case "command":
            return (
              <PaletteChoice
                accessibilityLabel={item.command.label}
                leading={<CommandTile command={item.command} />}
                title={item.command.label}
                needle={needle}
                highlighted={item.key === selected}
                trailing={
                  item.command.kind === undefined ? undefined : (
                    <html.span style={textStyles.meta}>{item.command.kind}</html.span>
                  )
                }
                onPress={() => onChoose(item)}
              />
            );
          case "more":
            return (
              <PaletteChoice
                accessibilityLabel={item.loading ? "Loading chats" : "Load more chats"}
                leading={
                  <SymbolView
                    name="arrow.down.circle"
                    size={iconSizes.button}
                    tintColor={theme.secondaryLabel}
                    weight="semibold"
                  />
                }
                title={item.loading ? "Loading chats…" : "Load more chats"}
                needle=""
                highlighted={item.key === selected}
                disabled={item.loading}
                onPress={() => onChoose(item)}
              />
            );
          default: {
            const exhaustive: never = item;
            return exhaustive;
          }
        }
      }}
      ListEmptyComponent={
        <html.div style={styles.empty}>
          <html.p style={[textStyles.content, textTones.secondaryLabel, styles.emptyText]}>
            No matches
          </html.p>
        </html.div>
      }
    />
  );
}

function ChatChoice({
  session,
  needle,
  highlighted,
  staleSince,
  onPress,
}: {
  session: SessionInfo;
  needle: string;
  highlighted: boolean;
  staleSince: number | undefined;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { client, store } = useHost();
  const provider = sessionProvider({ session, client, store });
  const current = sessionState(session);
  const running = current === "working" || current === "retrying";
  const state = running && staleSince !== undefined ? "stale" : current;
  const status =
    state === "stale" ? `Last seen ${rowStatus(session).toLowerCase()}` : rowStatus(session);
  const quiet = QUIET_STATES.has(state);
  const name = session.name === null || session.name === "" ? "New chat" : session.name;

  return (
    <PaletteChoice
      accessibilityLabel={`${name}, ${status}`}
      leading={
        <ProviderTile
          provider={provider}
          status={state}
          ring={highlighted ? theme.buttonFill : theme.elevated}
        />
      }
      title={name}
      needle={needle}
      highlighted={highlighted}
      trailing={
        <html.span
          style={[textStyles.stateWord, !quiet && textTones[runStateTones[state]], styles.state]}
        >
          {status}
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
  disabled = false,
}: {
  accessibilityLabel: string;
  leading: ReactNode;
  title: string;
  needle: string;
  highlighted: boolean;
  trailing?: ReactNode;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: highlighted, disabled, busy: disabled }}
      disabled={disabled}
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
          <html.span style={[textStyles.body, styles.choiceTitle]}>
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

const layout = StyleSheet.create({
  fill: { flex: 1 },
  area: { flex: 1 },
  results: { flex: 1, minHeight: 0 },
});

const input = StyleSheet.create({
  text: {
    flex: 1,
    fontSize: typeScale.body.fontSize,
    lineHeight: typeScale.body.lineHeight,
    minHeight: sizes.target,
    paddingVertical: 0,
  },
});

const TEXT_START = commandPanel.inset * 2 + commandPanel.slot;

const styles = css.create({
  panel: {
    boxSizing: "border-box",
    minHeight: 0,
    overflow: "hidden",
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
  room: (height: number) => ({ height, maxHeight: height }),
  header: { display: "flex", flexDirection: "column" },
  connection: { margin: 0, paddingInline: space.tight, paddingBottom: space.control },
  grabberRow: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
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
    boxSizing: "border-box",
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
    boxSizing: "border-box",
    paddingBlock: space.control,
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
  state: { flexShrink: 1, maxWidth: sizes.formLabel, lineClamp: 1, textAlign: "end" },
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
