import { router, useFocusEffect } from "expo-router";
import { Stack } from "expo-router/stack";
import { useRef, useState } from "react";
import { AppState, Keyboard, ScrollView, View } from "react-native";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { HostSheets, useScanStart } from "../computers/host-sheets.tsx";
import type { HostSheet } from "../computers/host-sheets.tsx";
import { workspaceName } from "../composer/workspace-menu.ts";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { useWorkLiveActivitySync } from "../activity/live-activity.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { SessionRowsSkeleton } from "../ui/skeleton.tsx";
import { controls, spacing, textStyles, tokens, useTheme } from "../ui/theme.ts";
import { tickWhileForeground } from "./inbox-clock.ts";
import { ProjectSection } from "./project-section.tsx";
import { CommandPalette } from "./command-palette.tsx";
import type { PaletteCommand } from "./command-palette.tsx";
import {
  groupByProject,
  inProgress,
  needsAttention,
  needsInput,
  useSessionList,
} from "./sessions.ts";

const SEARCH_DEBOUNCE_MS = 250;

const PALETTE_PULL = 80;

export function InboxScreen() {
  const theme = useTheme();
  const { client, connection, hosts, switchTo } = useHost();
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);
  const [project, setProject] = useState<string>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [sheet, setSheet] = useState<HostSheet>();
  const scan = useScanStart(setSheet);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { list, busy, error, updated, refresh, more } = useSessionList(client, search);
  const folders = useRegistryFolders();
  const [palette, setPalette] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const sessions = (list.kind === "ready" ? list.sessions : []).filter(
    (session) => !session.archived,
  );

  useWorkLiveActivitySync(
    sessions.filter(inProgress),
    sessions.filter((session) => needsInput(session) && !inProgress(session)),
  );

  useFocusEffect(() => tickWhileForeground({ appState: AppState, tick: () => setNow(Date.now()) }));

  useMountEffect(() => () => clearTimeout(searchTimer.current));

  const names = new Map(
    folders.kind === "ready" ? folders.all.map((row) => [row.id, workspaceName(row)]) : [],
  );

  const available = new Set(folders.kind === "ready" ? folders.ready.map((row) => row.id) : []);
  const projects = groupByProject(sessions);

  const shown = projects
    .filter((group) => project === undefined || group.workspace === project)
    .map((group) => ({
      ...group,
      sessions: activeOnly
        ? group.sessions.filter((session) => inProgress(session) || needsAttention(session))
        : group.sessions,
    }))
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
        icon: "folder.fill" as const,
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
      label: "Add Host by Address",
      icon: "plus.circle.fill",
      run: () => setSheet({ kind: "connect", initial: undefined, now: false }),
    },
    {
      key: "reconnect",
      label: `Reconnect to ${connection.name}`,
      icon: "arrow.clockwise.circle.fill",
      run: refresh,
    },
    {
      key: "settings",
      label: "Settings",
      icon: "gearshape.fill",
      run: () => router.push("/settings"),
    },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: theme.grouped }}>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Menu accessibilityLabel={`Host ${connection.name}, switch host`}>
          <Stack.Toolbar.Label>{connection.name}</Stack.Toolbar.Label>
          <Stack.Toolbar.Menu inline title="Hosts">
            {hosts.map((host) => (
              <Stack.Toolbar.MenuAction
                key={host.url}
                isOn={host.url === connection.url}
                onPress={() => {
                  if (host.url !== connection.url) void switchTo(host);
                }}
              >
                {host.name}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction icon="qrcode.viewfinder" onPress={() => void scan()}>
              Scan Pairing Code
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="plus.circle.fill"
              onPress={() => setSheet({ kind: "connect", initial: undefined, now: false })}
            >
              Add Host
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel="New agent"
          onPress={() => startAgent()}
        />
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Host options">
          <Stack.Toolbar.MenuAction icon="square.and.pencil" onPress={() => startAgent()}>
            New Agent
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="pencil.circle.fill"
            onPress={() => setSheet({ kind: "edit", connection })}
          >
            Edit Host
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="arrow.clockwise.circle.fill" onPress={refresh}>
            Reconnect
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.SearchBar
        placeholder="Search agents"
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
          onPress={() => router.push("/settings")}
        />
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.SearchBarSlot />
        <Stack.Toolbar.Spacer width={spacing.sm} />
        <Stack.Toolbar.Menu
          icon="line.3.horizontal.decrease.circle.fill"
          accessibilityLabel="Filter by project"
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
          tintColor={activeOnly ? theme.accentFill : undefined}
          hidden={searching}
          onPress={() => setActiveOnly((value) => !value)}
        />
      </Stack.Toolbar>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: spacing.xl, gap: spacing.md }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScrollEndDrag={(event) => {
          const { contentOffset, contentInset } = event.nativeEvent;

          if (-(contentOffset.y + contentInset.top) > PALETTE_PULL) setPalette(true);
        }}
      >
        {list.kind === "loading" && <SessionRowsSkeleton />}
        {list.kind === "failed" && (
          <EmptyState
            title={`Can't reach ${connection.name}`}
            description={list.message}
            systemImage="desktopcomputer.trianglebadge.exclamationmark"
          >
            <html.div style={styles.stateActions}>
              <GlassButton label="Try Again" onPress={refresh} />
              <GlassButton
                label="Edit Host"
                systemImage="pencil.circle.fill"
                onPress={() => setSheet({ kind: "edit", connection })}
              />
            </html.div>
          </EmptyState>
        )}
        {list.kind === "ready" &&
          (shown.length === 0 ? (
            <EmptyState
              title={
                search !== ""
                  ? "No matching agents"
                  : filtered
                    ? "Nothing active"
                    : `No agents on ${connection.name}`
              }
              description={
                search !== ""
                  ? "Try another name."
                  : filtered
                    ? "No agents here are working or waiting on you."
                    : undefined
              }
              systemImage="square.stack.fill"
            >
              <html.div style={styles.stateActions}>
                {filtered ? (
                  <GlassButton
                    label="Show All Agents"
                    onPress={() => {
                      setActiveOnly(false);
                      setProject(undefined);
                    }}
                  />
                ) : search === "" ? (
                  <GlassButton label="New Agent" prominent onPress={() => startAgent()} />
                ) : null}
              </html.div>
            </EmptyState>
          ) : (
            shown.map((group) => {
              const name = names.get(group.workspace) ?? "Other";

              return (
                <ProjectSection
                  key={group.workspace}
                  name={name}
                  sessions={group.sessions}
                  now={now}
                  collapsed={collapsed.has(group.workspace)}
                  onToggle={() => toggle(group.workspace)}
                  onNew={
                    available.has(group.workspace) ? () => startAgent(group.workspace) : undefined
                  }
                />
              );
            })
          ))}
        {list.kind === "ready" && list.next !== undefined && (
          <html.button
            onClick={() => {
              if (!busy) more();
            }}
            aria-busy={busy}
            style={styles.showMore}
          >
            <html.span aria-live="polite" style={textStyles.secondary}>
              {busy ? "Loading…" : "Show More"}
            </html.span>
          </html.button>
        )}
        {error !== undefined && (
          <html.p role="alert" style={[textStyles.error, styles.note]}>
            {error}
          </html.p>
        )}
        {updated !== undefined && (
          <html.p style={[textStyles.caption, styles.note]}>{updated}</html.p>
        )}
      </ScrollView>
      <HostSheets sheet={sheet} onChange={setSheet} />
      <CommandPalette
        open={palette}
        sessions={sessions}
        commands={commands}
        onOpenChat={(session) => router.push(`/chat/${session.id}`)}
        onClose={() => setPalette(false)}
      />
    </View>
  );
}

const styles = css.create({
  stateActions: {
    display: "flex",
    flexDirection: "row",
    gap: spacing.sm,
    paddingTop: spacing.md,
  },
  note: { margin: 0, paddingInline: spacing.gutter },
  showMore: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    minHeight: controls.touchTarget,
    justifyContent: "center",
    borderWidth: 0,
    backgroundColor: { default: "transparent", ":active": tokens.fill },
  },
});
