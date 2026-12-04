import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Stack } from "expo-router/stack";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import type { SessionInfo } from "@nyte-ai/sdk";
import { AppState, Keyboard, StyleSheet } from "react-native";
import type { NativeScrollEvent } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { HostSheets, useScanStart } from "../computers/host-sheets.tsx";
import type { HostSheet } from "../computers/host-sheets.tsx";
import { workspaceName } from "../composer/workspace-menu.ts";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { ShowMore } from "../ui/list-parts.tsx";
import { SessionRowsSkeleton } from "../ui/skeleton.tsx";
import { layout, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { tickWhileForeground } from "./inbox-clock.ts";
import { ProjectList } from "./project-section.tsx";
import { CommandPalette } from "./command-palette.tsx";
import type { PaletteCommand } from "./command-palette.tsx";
import { InboxBanner, useShownStatus } from "./inbox-banner.tsx";
import { HostMenu } from "./host-menu.tsx";
import { groupByProject, unsettled, useSessionList } from "./sessions.ts";
import type { ProjectGroup } from "./sessions.ts";

const SEARCH_DEBOUNCE_MS = 250;

const PALETTE_PULL = 80;

const HINT_FADE_FROM = PALETTE_PULL / 4;

export function InboxScreen() {
  const theme = useTheme();
  const { client, connection, hosts, switchTo } = useHost();
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const { active } = useLocalSearchParams<{ active?: string }>();
  const [activeOnly, setActiveOnly] = useState(active === "1");
  const [linkedActive, setLinkedActive] = useState(active);

  if (active !== linkedActive) {
    setLinkedActive(active);

    if (active === "1") setActiveOnly(true);
  }

  const [project, setProject] = useState<ProjectGroup["workspace"]>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [sheet, setSheet] = useState<HostSheet>();
  const scan = useScanStart(setSheet);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const visible = (session: SessionInfo) =>
    !session.archived &&
    (project === undefined || session.workspace === project) &&
    (!activeOnly || unsettled(session));

  const folders = useRegistryFolders();
  const [now, setNow] = useState(() => Date.now());

  const {
    list,
    busy,
    status,
    updatedAt,
    names: savedNames,
    refresh,
    more,
  } = useSessionList({
    client,
    url: connection.url,
    search,
    visible,
    workspaces: folders.kind === "ready" ? folders.all : undefined,
    now,
  });

  const shownStatus = useShownStatus(status);
  const seenAt = shownStatus.kind === "live" ? undefined : (updatedAt ?? now);
  const [palette, setPalette] = useState(false);
  const restingInset = useHeaderHeight();
  const pull = useSharedValue(0);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      pull.set(pullDistance(event, restingInset));
    },
    onEndDrag: (event) => {
      if (pullDistance(event, restingInset) > PALETTE_PULL) scheduleOnRN(setPalette, true);
    },
  });

  const sessions = (list.kind === "ready" ? list.sessions : []).filter(
    (session) => !session.archived,
  );

  useFocusEffect(() => tickWhileForeground({ appState: AppState, tick: () => setNow(Date.now()) }));

  useMountEffect(() => () => clearTimeout(searchTimer.current));

  const names: ReadonlyMap<string, string> =
    folders.kind === "ready"
      ? new Map(folders.all.map((row) => [row.id, workspaceName(row)]))
      : (savedNames ?? new Map<string, string>());

  const available = new Set(folders.kind === "ready" ? folders.ready.map((row) => row.id) : []);
  const projects = groupByProject(sessions);

  const shown = projects
    .map((group) => ({ ...group, sessions: group.sessions.filter(visible) }))
    .filter((group) => group.sessions.length > 0);

  const startAgent = (workspace?: string) => {
    if (workspace !== undefined && folders.kind === "ready") folders.choose(workspace);
    Keyboard.dismiss();
    router.push("/new");
  };

  const toggle = (workspace: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);

      if (!next.delete(workspace)) next.add(workspace);

      return next;
    });

  const filtered = activeOnly || project !== undefined;

  const commands: readonly PaletteCommand[] = [
    { key: "new", label: "New Agent", icon: "square.and.pencil", run: () => startAgent() },
    ...projects
      .filter((group) => available.has(group.workspace))
      .map((group) => ({
        key: `new/${group.workspace}`,
        label: `New Agent in ${names.get(group.workspace) ?? "Other"}`,
        icon: "square.and.pencil" as const,
        run: () => startAgent(group.workspace),
      })),
    ...hosts
      .filter((host) => host.url !== connection.url)
      .map((host) => ({
        key: `host/${host.url}`,
        label: `Switch to ${host.name}`,
        icon: "desktopcomputer" as const,
        detail: "Host",
        run: () => void switchTo(host),
      })),
    {
      key: "active",
      label: activeOnly ? "Show All Agents" : "Show Only Active Agents",
      icon: "eye.fill",
      run: () => setActiveOnly((value) => !value),
    },
    { key: "scan", label: "Scan Pairing Code", icon: "qrcode.viewfinder", run: () => void scan() },
    {
      key: "add",
      label: "Add Host",
      icon: "plus",
      run: () => setSheet({ kind: "connect", initial: undefined }),
    },
    {
      key: "reconnect",
      label: `Reconnect to ${connection.name}`,
      icon: "arrow.clockwise",
      run: refresh,
    },
    {
      key: "settings",
      label: "Open Settings",
      icon: "gearshape.fill",
      run: () => router.push("/settings"),
    },
  ];

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View>
          <HostMenu
            connection={connection}
            hosts={hosts}
            client={client}
            warning={
              shownStatus.kind === "offline"
                ? "offline"
                : shownStatus.kind === "live" || shownStatus.kind === "connecting"
                  ? undefined
                  : "unreachable"
            }
            switchTo={switchTo}
            onScan={() => void scan()}
            onAdd={() => setSheet({ kind: "connect", initial: undefined })}
          />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel="New agent"
          onPress={() => startAgent()}
        />
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Host options">
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction icon="square.and.pencil" onPress={() => startAgent()}>
              New Agent
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction
              icon="pencil"
              onPress={() => setSheet({ kind: "edit", connection })}
            >
              Edit Host
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="arrow.clockwise" onPress={refresh}>
              Reconnect
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.SearchBar
        placeholder={
          project === undefined ? "Search agents" : `Search ${names.get(project) ?? "Other"}`
        }
        onFocus={() => setSearching(true)}
        onCancelButtonPress={() => {
          clearTimeout(searchTimer.current);
          setSearch("");
          setSearching(false);
        }}
        onChangeText={(event) => {
          const text = event.nativeEvent.text.trim();
          clearTimeout(searchTimer.current);
          searchTimer.current = setTimeout(() => setSearch(text), SEARCH_DEBOUNCE_MS);
        }}
      />
      <Stack.Toolbar placement="bottom">
        <Stack.Toolbar.Button
          icon="gearshape.fill"
          accessibilityLabel="Settings"
          hidden={searching}
          onPress={() => router.push("/settings")}
        />
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.SearchBarSlot />
        <Stack.Toolbar.Spacer width={layout.controlGap} />
        <Stack.Toolbar.Menu
          icon="line.3.horizontal.decrease"
          accessibilityLabel="Filter by project"
          variant={project === undefined ? "plain" : "prominent"}
          tintColor={project === undefined ? undefined : theme.selectedAccent}
          hidden={searching}
        >
          <Stack.Toolbar.MenuAction
            isOn={project === undefined}
            onPress={() => setProject(undefined)}
          >
            All Projects
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu inline>
            {projects.map((group) => (
              <Stack.Toolbar.MenuAction
                key={group.workspace}
                icon="folder.fill"
                isOn={project === group.workspace}
                onPress={() => setProject(group.workspace)}
              >
                {names.get(group.workspace) ?? "Other"}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button
          icon="eye.fill"
          accessibilityLabel="Show only active agents"
          selected={activeOnly}
          variant={activeOnly ? "prominent" : "plain"}
          tintColor={activeOnly ? theme.selectedAccent : undefined}
          hidden={searching}
          onPress={() => setActiveOnly((value) => !value)}
        />
      </Stack.Toolbar>
      <Animated.ScrollView
        style={scroll.fill}
        contentContainerStyle={scroll.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
      >
        <PaletteHint pull={pull} />
        {list.kind !== "failed" && (
          <InboxBanner
            status={shownStatus}
            host={connection.name}
            updatedAt={updatedAt}
            onRetry={refresh}
            onEdit={() => setSheet({ kind: "edit", connection })}
          />
        )}
        {list.kind === "loading" && <SessionRowsSkeleton />}
        {list.kind === "failed" && (
          <Centered>
            <EmptyState
              title={`Can\u2019t reach ${connection.name}`}
              description={list.message}
              systemImage="desktopcomputer.trianglebadge.exclamationmark"
            >
              <Button label="Try Again" size="compact" onPress={refresh} />
              <Button
                label="Edit Host"
                variant="secondary"
                size="compact"
                onPress={() => setSheet({ kind: "edit", connection })}
              />
            </EmptyState>
          </Centered>
        )}
        {list.kind === "ready" &&
          (shown.length === 0 ? (
            <Centered>
              {search !== "" ? (
                <EmptyState
                  title="No matching agents"
                  description="Try another name."
                  systemImage="magnifyingglass"
                />
              ) : filtered ? (
                <EmptyState
                  title="Nothing active"
                  description="No agents here are working or waiting on you."
                  systemImage="eye.fill"
                >
                  <Button
                    label="Show All Agents"
                    variant="secondary"
                    size="compact"
                    onPress={() => {
                      setActiveOnly(false);
                      setProject(undefined);
                    }}
                  />
                </EmptyState>
              ) : (
                <EmptyState
                  title={`No agents on ${connection.name}`}
                  description="Start one and it shows up here."
                  systemImage="tray.fill"
                >
                  <Button label="New Agent" size="compact" onPress={() => startAgent()} />
                </EmptyState>
              )}
            </Centered>
          ) : (
            <ProjectList
              groups={shown}
              names={names}
              now={now}
              seenAt={seenAt}
              open
              collapsed={collapsed}
              onToggle={toggle}
            />
          ))}
        {list.kind === "ready" && list.next !== undefined && (
          <ShowMore busy={busy} onPress={more} />
        )}
      </Animated.ScrollView>
      <HostSheets sheet={sheet} onChange={setSheet} />
      <CommandPalette
        open={palette}
        sessions={sessions}
        commands={commands}
        onOpenChat={(session) => router.push(`/chat/${session.id}`)}
        onClose={() => setPalette(false)}
      />
    </>
  );
}

function pullDistance(
  { contentOffset, contentInset }: Pick<NativeScrollEvent, "contentOffset" | "contentInset">,
  restingInset: number,
) {
  "worklet";

  return -(contentOffset.y + contentInset.top) - restingInset;
}

function PaletteHint({ pull }: { pull: SharedValue<number> }) {
  const [armed, setArmed] = useState(false);

  useAnimatedReaction(
    () => pull.get() > PALETTE_PULL,
    (next, previous) => {
      if (next === previous) return;
      scheduleOnRN(setArmed, next);

      if (next) scheduleOnRN(haptic, "selection");
    },
  );

  const fade = useAnimatedStyle(() => ({
    opacity: interpolate(pull.get(), [HINT_FADE_FROM, PALETTE_PULL], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[scroll.hint, fade]}
    >
      <Glyph name="command" size="status" tone={armed ? "label" : "secondaryLabel"} />
      <html.span style={[textStyles.meta, armed ? textTones.label : null]}>
        {armed ? "Release for commands" : "Pull for commands"}
      </html.span>
    </Animated.View>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <html.div style={styles.centered}>{children}</html.div>;
}

const scroll = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: space.turn },
  hint: {
    position: "absolute",
    top: -layout.target,
    left: 0,
    right: 0,
    height: layout.target,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: layout.glyphLabelGap,
  },
});

const styles = css.create({
  centered: { display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "center" },
});
