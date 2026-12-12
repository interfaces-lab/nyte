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
import type { ChatsRow } from "@nyte-ai/sdk/server";
import type { ChatMarks, TaskState } from "@nyte-ai/sdk/view";
import { useHost } from "../computers/host-context.tsx";
import { useDrawer } from "../ui/drawer.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { Inset, LayoutModalBoundary } from "../ui/layout.tsx";
import { ACCESSIBILITY_FONT_SCALE, rowHeights } from "../ui/row.tsx";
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
  useIconTint,
  useTheme,
} from "../ui/theme.ts";
import { commandLabel, paletteItems, paletteCommands } from "./palette-commands.ts";
import type { PaletteCommand, PaletteItem } from "./palette-commands.ts";
import { useInbox } from "./inbox-data.ts";
import type { Inbox } from "./inbox-data.ts";
import type { InboxActions } from "./inbox-actions.ts";
import type { InboxShow } from "./inbox-show.ts";
import { useInboxSearch } from "./inbox-search.ts";
import { sessionSummary } from "./sessions.ts";

const PLACEHOLDER = "Search chats and commands";

const QUIET_STATES: ReadonlySet<RunState> = new Set(["finished", "stale"]);

const DROP = {
  offset: space.slot,
  timing: { duration: 180, easing: Easing.out(Easing.cubic) },
} as const;

function drop(): LayoutAnimation {
  "worklet";

  return {
    initialValues: { transform: [{ translateY: -DROP.offset }] },
    animations: { transform: [{ translateY: withTiming(0, DROP.timing) }] },
  };
}

type PaletteSelection = Exclude<PaletteItem, { kind: "header" }>;

/** Pull and keyboard shortcuts all open the same focused search. */
export function useCommandPalette(shown: boolean) {
  const drawer = useDrawer();
  const [open, setOpen] = useState(false);
  const show = () => {
    if (drawer?.open) drawer.hide(true);
    setOpen(true);
  };
  useKeyCommand("palette", shown ? show : undefined);
  return { open, show, close: () => setOpen(false) };
}

/** Native command search. Selected actions run only after the presentation has dismissed. */
export function CommandPalette({
  palette,
  inbox,
  actions,
  show,
}: {
  palette: ReturnType<typeof useCommandPalette>;
  inbox: Inbox;
  actions: InboxActions;
  show?: InboxShow;
}) {
  const { host, hosts } = useHost();
  const { open, close: onClose } = palette;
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
              sessions={inbox.chats}
              marks={inbox.marks}
              commands={paletteCommands({ inbox, actions, host, hosts, show })}
              staleSince={inbox.staleSince}
              onClose={close}
              onChoose={dismiss}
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
  marks,
  commands,
  staleSince,
  onClose,
  onChoose,
}: {
  searchInput: RefObject<TextInputInstance | null>;
  open: boolean;
  closing: boolean;
  sessions: readonly ChatsRow[];
  marks: ChatMarks;
  commands: readonly PaletteCommand[];
  staleSince: number | undefined;
  onClose: () => void;
  onChoose: (run: () => void) => void;
}) {
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<string>();
  const [room, setRoom] = useState<number>();
  const [headerHeight, setHeaderHeight] = useState<number>();
  const [resultsHeight, setResultsHeight] = useState<number>();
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
    sessions:
      needle === ""
        ? sessions.filter((row) => marks(row) !== "done")
        : debouncing || inbox.content.kind !== "rows"
          ? sessions
          : inbox.content.rows,
    marks,
    commands,
    paging,
  });
  const choices = items.filter(
    (item): item is PaletteSelection =>
      item.kind !== "header" && !(item.kind === "more" && item.loading),
  );
  const selected = choices.find((item) => item.key === selection) ?? choices[0];
  const shownStaleSince = needle === "" ? staleSince : inbox.staleSince;
  const contentHeight =
    headerHeight === undefined || resultsHeight === undefined
      ? commandPanel.height
      : space.control + headerHeight + Math.max(rowHeights.detail, resultsHeight) + space.slot;
  const height = Math.min(commandPanel.height, room ?? viewport.height - insets.top, contentHeight);
  const highlighted = selection !== undefined || needle !== "" ? selected?.key : undefined;

  const chooseItem = (item: PaletteSelection) => {
    if (!open || closing) return;
    switch (item.kind) {
      case "chat":
        onChoose(() => router.navigate(`/chat/${item.row.id}`));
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
    const at = choices.findIndex((item) => item.key === highlighted);
    const next = choices[Math.min(Math.max(at + by, 0), choices.length - 1)];
    if (next === undefined || next.key === highlighted) return;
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
            layout.fill,
            {
              paddingTop: insets.top + space.glyphLabel,
              paddingBottom: Math.max(insets.bottom, space.slot),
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
                style={layout.column}
                entering={reduced ? undefined : drop}
                accessibilityViewIsModal
                onAccessibilityEscape={onClose}
              >
                <html.div style={[styles.panel, styles.room(height)]}>
                  <GestureDetector gesture={flingUp}>
                    <View onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}>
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
                    </View>
                  </GestureDetector>
                  <PaletteResults
                    items={items}
                    onHeight={setResultsHeight}
                    needle={needle}
                    selected={highlighted}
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
  const { fontScale } = useWindowDimensions();
  const large = fontScale >= ACCESSIBILITY_FONT_SCALE;
  const minHeight = Math.max(
    sizes.target,
    typeScale.body.lineHeight * fontScale + space.control * 2,
  );

  return (
    <html.div style={styles.search}>
      <html.div style={styles.field}>
        <html.div style={styles.slot}>
          <SymbolView
            name="magnifyingglass"
            size={iconSizes.status}
            tintColor={theme.secondaryLabel}
            weight="semibold"
          />
        </html.div>
        <TextInput
          autoFocus
          ref={searchInput}
          editable={!closing}
          value={query}
          onChangeText={onChange}
          placeholder={large ? "Search" : PLACEHOLDER}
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
          style={[input.text, { color: theme.label, minHeight }]}
        />
      </html.div>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Cancel"
        onPress={onCancel}
        style={layout.cancel}
      >
        {({ pressed }) =>
          large ? (
            <SymbolView name="xmark" size={iconSizes.button} tintColor={theme.label} />
          ) : (
            <html.span style={[textStyles.cardButton, textTones.link, pressed && styles.pressed]}>
              Cancel
            </html.span>
          )
        }
      </Pressable>
    </html.div>
  );
}

function PaletteResults({
  items,
  onHeight,
  needle,
  selected,
  staleSince,
  onChoose,
  results,
}: {
  items: readonly PaletteItem[];
  onHeight: (height: number) => void;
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
      onContentSizeChange={(_: number, height: number) => onHeight(height)}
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
                row={item.row}
                mark={item.mark}
                needle={needle}
                highlighted={item.key === selected}
                staleSince={staleSince}
                onPress={() => onChoose(item)}
              />
            );
          case "command":
            return (
              <PaletteChoice
                accessibilityLabel={commandLabel(item.command)}
                leading={<CommandTile command={item.command} />}
                title={item.command.label}
                needle={needle}
                highlighted={item.key === selected}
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
  row,
  mark,
  needle,
  highlighted,
  staleSince,
  onPress,
}: {
  row: ChatsRow;
  mark: TaskState;
  needle: string;
  highlighted: boolean;
  staleSince: number | undefined;
  onPress: () => void;
}) {
  const theme = useTheme();
  const large = useWindowDimensions().fontScale >= ACCESSIBILITY_FONT_SCALE;
  const { title: name, state, label: status } = sessionSummary(row, mark, staleSince !== undefined);
  const quiet = QUIET_STATES.has(state);

  return (
    <PaletteChoice
      accessibilityLabel={`${name}, ${status}`}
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
        <html.span
          style={[
            textStyles.stateWord,
            !quiet && textTones[runStateTones[state]],
            !large && styles.state,
          ]}
        >
          {status}
        </html.span>
      }
      onPress={onPress}
    />
  );
}

function CommandTile({ command }: { command: PaletteCommand }) {
  const tint = useIconTint(command.tint);
  return (
    <LitTile tint={tint}>
      <SymbolView name={command.icon} size={litTile.glyph} tintColor={tint.ink} weight="semibold" />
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
  disabled,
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
  const large = useWindowDimensions().fontScale >= ACCESSIBILITY_FONT_SCALE;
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
          <html.div style={[styles.choiceCopy, large && styles.stacked]}>
            <html.span style={[textStyles.body, large ? styles.largeTitle : styles.choiceTitle]}>
              <BoldMatch text={title} needle={needle} />
            </html.span>
            {trailing}
          </html.div>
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
  column: { width: "100%", maxWidth: commandPanel.maxWidth, alignSelf: "center" },

  results: { flex: 1, minHeight: 0 },
  cancel: {
    minHeight: sizes.target,
    minWidth: sizes.target,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.tight,
  },
});

const input = StyleSheet.create({
  text: {
    flex: 1,
    fontSize: typeScale.body.fontSize,
    paddingVertical: 0,
  },
});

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
    gap: commandPanel.inset,
    minHeight: sizes.target,
    paddingInlineStart: commandPanel.inset - space.tight,
    paddingInlineEnd: commandPanel.inset,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    backgroundColor: tokens.buttonFill,
  },
  pressed: { opacity: opacities.pressed },
  sectionHeader: {
    margin: 0,
    paddingBlock: space.tight,
    paddingInlineStart: commandPanel.inset,
    paddingInlineEnd: commandPanel.inset,
    textAlign: "start",
  },
  laterHeader: { paddingTop: space.gutter },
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
  state: { flexShrink: 0, maxWidth: sizes.formLabel, lineClamp: 2, textAlign: "end" },
  choiceCopy: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: commandPanel.inset,
  },
  stacked: { flexDirection: "column", alignItems: "stretch", gap: space.tight },
  largeTitle: { lineClamp: 2, textAlign: "start" },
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
