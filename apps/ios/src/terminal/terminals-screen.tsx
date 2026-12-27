import { useRef, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import type { ScrollViewInstance } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import Animated, { FadeOut, useReducedMotion } from "react-native-reanimated";
import type { IdChat, IdTerminal, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { Terminal } from "../../modules/nyte-terminal/src/terminal.tsx";
import type { TerminalConnection } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { folderLabel, projectName } from "../composer/projects.ts";
import { useProjects } from "../inbox/server-feeds.tsx";
import { haptic } from "../ui/haptics.ts";
import { useScreenInsets } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, space, useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { useTerminalActions, useTerminals } from "./terminal-actions.ts";
import { useTerminalColors } from "./terminal-colors.ts";
import { TerminalDock, terminalDockReserve } from "./terminal-dock.tsx";
import { TerminalGrid } from "./terminal-grid.tsx";
import { renderHeading, TerminalMenu } from "./terminal-header.tsx";
import {
  pageAfter,
  pageOrder,
  primaryAction,
  scopeKey,
  findScope,
  startedByAgent,
  terminalsIn,
} from "./terminal-list.ts";
import type { TerminalScope } from "./terminal-list.ts";
import { TerminalPool } from "./terminal-pool.ts";
import {
  lastTerminal,
  rememberTerminal,
  savedFontSize,
  saveFontSize,
} from "./terminal-transport.ts";

const OUTPUT_LINES = 200;

const NO_PAGES: readonly IdTerminal[] = [];

export function TerminalsScreen({
  scope: givenScope,
  folder: givenFolder,
  opened,
  claim = false,
}: {
  scope?: TerminalScope;
  folder?: string;
  opened?: IdTerminal;
  claim?: boolean;
}) {
  const { connection: server, host } = useHost();
  const feed = useTerminals();
  const projects = useProjects();
  const actions = useTerminalActions();
  const [pool] = useState(() => {
    const made = new TerminalPool(server, host.address);
    if (claim && opened !== undefined) made.page(opened).open();

    return made;
  });
  const [starting, setStarting] = useState<readonly IdTerminal[]>(
    claim && opened !== undefined ? [opened] : NO_PAGES,
  );
  const [pages, setPages] = useState(NO_PAGES);
  const [found, setFound] = useState<TerminalScope>();
  const [chosen, setChosen] = useState<IdTerminal | undefined>(opened);
  const [all, setAll] = useState(false);
  const [gridListed, setGridListed] = useState(false);
  const theme = useTheme();
  const pager = useRef<ScrollViewInstance>(null);
  const width = useWindowDimensions().width;

  const workspaces = projects.kind === "ready" ? projects.all : [];
  const listed = feed.status === "ready" ? feed.data.terminals : [];
  const first = listed.find((terminal) => terminal.id === opened);
  const scope =
    givenScope ?? found ?? (first === undefined ? undefined : findScope(first, workspaces));
  const here =
    scope === undefined
      ? listed.filter((terminal) => terminal.id === opened)
      : terminalsIn(listed, scope, workspaces);
  const records = new Map(here.map((terminal) => [terminal.id, terminal]));
  const ready = feed.status === "ready" && (scope?.kind === "chat" || projects.kind !== "loading");
  const pending = starting.filter((id) => !records.has(id));

  const order = ready ? pageOrder(pages, here, pending) : pages;
  const key = scope === undefined ? undefined : scopeKey(scope);
  const last = key === undefined ? undefined : lastTerminal(key);
  const shown =
    chosen === undefined
      ? (order.find((id) => id === last) ?? here[0]?.id ?? order[0])
      : ready
        ? pageAfter(chosen, pages, order)
        : chosen;

  if (givenScope === undefined && ready && scope !== found) setFound(scope);

  if (order !== pages) setPages(order);

  if (shown !== chosen && ready) setChosen(shown);

  if (ready && pending.length !== starting.length) setStarting(pending);

  const workspace =
    scope?.kind === "folder" ? workspaces.find((item) => item.id === scope.workspace) : undefined;
  const folder = workspace?.path ?? givenFolder ?? here[0]?.folder;
  const canStart = folder !== undefined && workspace?.exists !== false && !actions.starting;
  const place =
    workspace === undefined ? folder && folderLabel(folder).name : projectName(workspace);

  const show = (id: IdTerminal) => {
    setChosen(id);
    if (key !== undefined) rememberTerminal(key, id);
  };

  const turnTo = (id: IdTerminal, animated: boolean) => {
    pager.current?.scrollTo({ x: order.indexOf(id) * width, animated });
    show(id);
  };

  const start = () => {
    if (folder === undefined) return;
    actions.start(scope?.kind === "chat" ? { folder, chat: scope.chat } : { folder }, (id) => {
      pool.page(id).open();
      setStarting((known) => [...known, id]);
      setAll(false);
      show(id);
      pager.current?.scrollToEnd({ animated: false });
    });
  };

  if (shown === undefined || order.length === 0) {
    return (
      <Blank
        title={place ?? "Terminals"}
        feed={feed.status === "error" ? feed.message : ready ? undefined : "loading"}
        gone={scope === undefined}
        host={host.name}
        onNew={canStart ? start : undefined}
      />
    );
  }

  return (
    <View style={frame.fill}>
      {all ? (
        <Animated.View exiting={LEAVE} style={StyleSheet.absoluteFill}>
          <TerminalGrid
            pages={order}
            shown={shown}
            records={records}
            pool={pool}
            actions={actions}
            onListed={() => setGridListed(true)}
            onShow={(id) => {
              turnTo(id, false);
              setAll(false);
            }}
          />
          <TopFade color={theme.groupedPage} />
        </Animated.View>
      ) : null}
      <Pager
        pages={order}
        shown={shown}
        records={records}
        pool={pool}
        host={host.name}
        canStart={canStart}
        covered={all}
        scroller={pager}
        width={width}
        onSettle={show}
        onTurn={turnTo}
        onAll={() => {
          pool.page(shown).blur();
          setGridListed(false);
          setAll(true);
        }}
        onNew={start}
      />
      {all ? (
        <>
          <Stack.Screen
            options={{
              title: place ?? "Terminals",
              headerTitle: undefined,
              // WARNING: screens sets the edges only when this changes, on the scroll view first in the tree. Change it once the list is there.
              scrollEdgeEffects: gridListed ? GRID_EDGES : NO_EDGES,
            }}
          />
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Button
              icon="plus"
              accessibilityLabel="New Terminal"
              disabled={!canStart}
              onPress={start}
            >
              New Terminal
            </Stack.Toolbar.Button>
          </Stack.Toolbar>
        </>
      ) : null}
    </View>
  );
}

function Pager({
  pages,
  shown,
  records,
  pool,
  host,
  canStart,
  covered,
  scroller,
  width,
  onSettle,
  onTurn,
  onAll,
  onNew,
}: {
  pages: readonly IdTerminal[];
  shown: IdTerminal;
  records: ReadonlyMap<IdTerminal, TerminalsTerminal>;
  pool: TerminalPool;
  host: string;
  canStart: boolean;
  covered: boolean;
  scroller: RefObject<ScrollViewInstance | null>;
  width: number;
  onSettle: (id: IdTerminal) => void;
  onTurn: (id: IdTerminal, animated: boolean) => void;
  onAll: () => void;
  onNew: () => void;
}) {
  const theme = useTheme();
  const colors = useTerminalColors();
  const insets = useScreenInsets();
  const actions = useTerminalActions();
  const server = useHost().connection;
  const still = useReducedMotion();
  const turn = {
    transitionProperty: ["opacity", "transform"],
    transitionDuration: still ? 0 : TURN_MS,
    transitionTimingFunction: "ease-out" as const,
  };
  const [fontSize, setFontSize] = useState(savedFontSize);
  const dragged = useRef(false);
  const place = pages.indexOf(shown);
  const terminal = pool.page(shown);
  const status = useSyncExternalStore(terminal.subscribe, terminal.snapshot);
  const record = records.get(shown);
  const action = primaryAction(record, status);
  const chat = record?.chat;

  const settle = (index: number) => {
    const id = pages[index];
    if (!dragged.current || id === undefined || id === shown) return;
    dragged.current = false;
    handKeyboard(terminal, pool.page(id));
    onSettle(id);
  };

  const act = () => {
    if (action === "take") terminal.take();

    if (action === "take" || action === "type") terminal.focus();

    if (record === undefined) return;

    if (action === "stop") actions.stop(record);

    if (action === "rerun") actions.rerun(record, () => pool.restarted(shown));
  };

  const send = async (to: IdChat): Promise<void> => {
    const output = (await terminal.text()).trimEnd().split("\n").slice(-OUTPUT_LINES).join("\n");
    await server
      .call("chats.send", {
        chat: to,
        id: `entry_${crypto.randomUUID()}`,
        text: `\`\`\`\n${output}\n\`\`\``,
      })
      .then(
        () => haptic("success"),
        (cause: unknown) => toast.error("Couldn't send", describeError(cause)),
      );
  };

  return (
    <View
      style={frame.fill}
      pointerEvents={covered ? "none" : "auto"}
      accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
    >
      {covered ? null : (
        <>
          <Stack.Screen
            options={{
              title: "Terminal",
              scrollEdgeEffects: NO_EDGES,
              headerTitle: renderHeading(record, terminal),
            }}
          />
          {record === undefined ? null : (
            <TerminalMenu
              terminal={record}
              connection={terminal}
              actions={actions}
              host={host}
              fontSize={fontSize}
              onFontSize={(size) => {
                saveFontSize(size);
                setFontSize(size);
              }}
              onSend={chat === undefined ? undefined : () => void send(chat)}
            />
          )}
        </>
      )}
      <Animated.View
        style={[
          frame.fill,
          turn,
          { backgroundColor: theme.paper, opacity: covered ? 0 : 1 },
          { transform: [{ scale: covered ? AWAY_SCALE : 1 }] },
        ]}
      >
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          alwaysBounceHorizontal
          directionalLockEnabled
          showsHorizontalScrollIndicator={false}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="always"
          style={frame.fill}
          onContentSizeChange={() => {
            // WARNING: contentOffset can't do this. The view puts that offset back after a later scrollTo.
            scroller.current?.scrollTo({ x: place * width, animated: false });
          }}
          onScrollBeginDrag={() => {
            dragged.current = true;
          }}
          onScrollEndDrag={(event) => {
            if (event.nativeEvent.contentOffset.x < -BACK_PULL && router.canGoBack()) router.back();
          }}
          onMomentumScrollEnd={(event) =>
            settle(Math.round(event.nativeEvent.contentOffset.x / width))
          }
        >
          {pages.map((id, index) => {
            const near = Math.abs(index - place) <= 1;
            const page = records.get(id);

            return (
              <View
                key={id}
                style={{ width }}
                accessibilityElementsHidden={id !== shown}
                importantForAccessibility={id === shown ? "auto" : "no-hide-descendants"}
              >
                {near ? (
                  <Terminal
                    terminal={pool.page(id)}
                    colors={colors}
                    fontSize={fontSize}
                    topInset={insets.top + space.control}
                    bottomInset={terminalDockReserve(insets.safe.bottom)}
                    readOnly={page !== undefined && startedByAgent(page)}
                    style={frame.fill}
                  />
                ) : null}
              </View>
            );
          })}
        </ScrollView>
        <TopFade color={theme.paper} />
      </Animated.View>
      <Animated.View
        pointerEvents="box-none"
        style={[
          frame.dock,
          turn,
          { transform: [{ translateY: covered ? terminalDockReserve(insets.safe.bottom) : 0 }] },
        ]}
      >
        <TerminalDock
          pages={pages}
          shown={shown}
          records={records}
          action={action}
          canStart={canStart}
          onAll={onAll}
          onNew={onNew}
          onAction={act}
          onShow={(id) => {
            if (id === shown) return;
            handKeyboard(terminal, pool.page(id));
            onTurn(id, Math.abs(pages.indexOf(id) - place) === 1);
          }}
        />
      </Animated.View>
    </View>
  );
}

function TopFade({ color }: { color: string }) {
  const height = useScreenInsets().top + space.control;

  return (
    <View
      pointerEvents="none"
      style={[
        frame.fade,
        {
          height,
          backgroundImage: `linear-gradient(180deg, ${color} 40%, ${color}00 100%)`,
        },
      ]}
    />
  );
}

function handKeyboard(from: TerminalConnection, to: TerminalConnection): void {
  if (!KeyboardController.isVisible()) return;
  const status = to.snapshot();

  if (status.phase === "live" && status.size.yours) to.focus();
  else from.blur();
}

function Blank({
  title,
  feed,
  gone,
  host,
  onNew,
}: {
  title: string;
  feed: string | undefined;
  gone: boolean;
  host: string;
  onNew: (() => void) | undefined;
}) {
  const theme = useTheme();

  return (
    <View style={[frame.fill, frame.centered, { backgroundColor: theme.groupedPage }]}>
      <Stack.Screen options={{ title, headerTitle: undefined }} />
      {feed === "loading" ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading terminals">
          <Loader size={iconSizes.row} color={theme.secondaryLabel} />
        </View>
      ) : feed !== undefined ? (
        <Unavailable
          title="Couldn’t load terminals"
          description={feed}
          systemImage="exclamationmark.triangle"
        />
      ) : gone ? (
        <Unavailable
          title="Terminal closed"
          description="This terminal is no longer on the server."
          systemImage="apple.terminal"
        />
      ) : (
        <Unavailable
          title="No terminals"
          description={`Start a shell on ${host} here.`}
          systemImage="apple.terminal"
          actions={
            onNew === undefined
              ? undefined
              : [{ label: "New Terminal", prominent: true, onPress: onNew }]
          }
        />
      )}
    </View>
  );
}

const NO_EDGES = { top: "hidden", bottom: "hidden" } as const;

const GRID_EDGES = { top: "hidden", bottom: "soft" } as const;

const BACK_PULL = 56;

const TURN_MS = 260;

const AWAY_SCALE = 0.9;

const LEAVE = FadeOut.duration(TURN_MS);

const frame = StyleSheet.create({
  fill: { flex: 1 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  fade: { position: "absolute", top: 0, left: 0, right: 0 },
  centered: { alignItems: "center", justifyContent: "center" },
});
