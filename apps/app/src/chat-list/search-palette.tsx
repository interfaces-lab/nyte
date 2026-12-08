import { Tabs } from "@nyte-ai/ui/tabs";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { SessionId, SessionInfo } from "@nyte-ai/sdk";
import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { formatTimeAgo } from "../lib/format.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { TaskMark } from "../components/task-mark.tsx";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Kbd } from "@nyte-ai/ui/kbd";
import { sessionTitle } from "@nyte-ai/plugin/client/presentation";
import { chatMark, useChats } from "../chats/index.ts";
import { useChatWindow } from "../window/index.ts";

import { labelRank, matchesWords } from "./palette-match.ts";
import { amongOptions, sessionsForNavigation } from "./session-view.ts";
import { useSessionSearch } from "../data/sessions.ts";
import { paletteTabStyles as styles } from "../components/palette-tabs.stylex.ts";
import { settingsSectionGroups } from "../settings-sections/sections.ts";
import { clientActionKeys, clientActions } from "../contract/client-actions.ts";
import type { AppAction } from "../contract/client-actions.ts";
import { appActions } from "../data/app-actions.ts";
import { nyte } from "../contract/nyte.ts";
import { actionIcons, settingsActionPages } from "../settings-sections/action-icons.ts";

const TABS = ["all", "agents", "actions", "settings"] as const;

type PaletteTab = (typeof TABS)[number];

interface SearchPaletteProps {
  /** The control that opens it. Without one, only its key and `open` do. */
  readonly trigger?: ReactElement;
  readonly open: boolean;
  readonly recentSessions: readonly SessionInfo[] | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenSession: (sessionId: SessionId) => void;
  /** Whether Open Home is listed: a window that shows one folder's chats leaves it out. */
  readonly home: boolean;
  /** Called after the palette ran `action`. */
  readonly onRan?: (action: AppAction) => void;
}

interface PaletteAction {
  readonly key: string;
  readonly label: string;
  readonly keywords: string;
  readonly icon: IconName;
  readonly group: "actions" | "settings";
  readonly shortcut: readonly string[];
  readonly run: () => void;
}

const TAB_LABELS = {
  all: "All",
  agents: "Chats",
  actions: "Actions",
  settings: "Settings",
} as const satisfies Readonly<Record<PaletteTab, string>>;

function ChatGroup({
  heading,
  sessions,
  onOpen,
}: {
  readonly heading: string;
  readonly sessions: readonly SessionInfo[];
  readonly onOpen: (sessionId: SessionId) => void;
}): ReactElement {
  const chats = useChats((directory) => directory);
  const unread = useChatWindow((snapshot) => snapshot.unread);
  const now = useNowMinute();

  return (
    <Command.Group heading={heading}>
      {sessions.map((session) => (
        <Command.Item
          key={session.id}
          value={session.id}
          leading={<TaskMark state={chatMark(session, chats)} unread={unread.has(session.id)} />}
          meta={formatTimeAgo(session.lastActivityAt, now)}
          onClick={() => onOpen(session.id)}
        >
          {sessionTitle(session)}
        </Command.Item>
      ))}
    </Command.Group>
  );
}

export function SearchPalette({
  trigger,
  open,
  recentSessions,
  onOpenChange,
  onOpenSession,
  home,
  onRan,
}: SearchPaletteProps): ReactElement {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<PaletteTab>("all");
  const [shownOpen, setShownOpen] = useState(open);

  if (open !== shownOpen) {
    setShownOpen(open);

    if (open) {
      setTab("all");
      setQuery("");
    }
  }

  const needle = query.trim();
  const includesAgents = tab === "all" || tab === "agents";
  const searchingAgents = includesAgents && needle !== "";
  const sessionSearch = useSessionSearch(query, open && searchingAgents);

  const sessions = searchingAgents
    ? sessionsForNavigation(sessionSearch.data?.items ?? [])
    : (recentSessions ?? []);

  const mac = nyte.platform === "darwin";
  const settingsSections = new Set(settingsSectionGroups().flat());

  const actions: readonly PaletteAction[] = Object.values(clientActions).flatMap((action) => {
    if (!("palette" in action)) return [];

    if (
      (action.id === "model-settings" || action.id === "profile-settings") &&
      !settingsSections.has(settingsActionPages[action.id])
    ) {
      return [];
    }

    if (action.id === "open-folder" && nyte.host.pickWorkspace === undefined) return [];

    if (action.id === "open-home" && !home) return [];

    return [
      {
        key: action.id,
        label: action.label,
        ...action.palette,
        icon: actionIcons[action.id],
        shortcut: clientActionKeys(action, mac),
        run: () => {
          appActions.run(action.action, "input" in action ? action.input : {});
          onRan?.(action.action);
        },
      },
    ];
  });

  const visibleActions =
    tab === "agents"
      ? []
      : actions
          .filter(
            (action) =>
              (tab === "all" || tab === action.group) &&
              matchesWords([action.label, action.keywords, action.group], query),
          )
          .toSorted((left, right) => labelRank(left.label, query) - labelRank(right.label, query));

  const shownSessions = includesAgents ? sessions : [];
  const [bestAction] = visibleActions;

  const actionsFirst =
    bestAction !== undefined &&
    labelRank(bestAction.label, query) <
      Math.min(...shownSessions.map((session) => labelRank(sessionTitle(session), query)));

  const chatRows = shownSessions.map((session) => session.id);
  const actionRows = visibleActions.map((action) => action.key);
  const rows = actionsFirst ? [...actionRows, ...chatRows] : [...chatRows, ...actionRows];

  const run = (action: () => void): void => {
    onOpenChange(false);
    action();
  };

  const loading =
    includesAgents &&
    (searchingAgents ? sessionSearch.data === undefined : recentSessions === undefined);

  const clearable = rows.length === 0 && !loading && needle !== "";

  const emptyMessage = (): string => {
    if (loading) return "Loading chats…";

    if (needle === "") return "No chats yet";

    const missed = {
      all: `Nothing matches "${needle}".`,
      agents: `No chats match "${needle}".`,
      actions: `No actions match "${needle}".`,
      settings: `No settings match "${needle}".`,
    }[tab];

    return `${missed} Press ${mac ? "Return" : "Enter"} to clear the search.`;
  };

  const chatGroup = shownSessions.length > 0 && (
    <ChatGroup
      heading={searchingAgents ? "Chats" : "Recent chats"}
      sessions={shownSessions}
      onOpen={(sessionId) => run(() => onOpenSession(sessionId))}
    />
  );

  const actionGroup = visibleActions.length > 0 && (
    <Command.Group heading={tab === "all" ? "Actions" : TAB_LABELS[tab]}>
      {visibleActions.map((action) => (
        <Command.Item
          key={action.key}
          value={action.key}
          leading={<Icon name={action.icon} size="md" />}
          shortcut={action.shortcut}
          onClick={() => run(action.run)}
        >
          {action.label}
        </Command.Item>
      ))}
    </Command.Group>
  );

  return (
    <Command.Root open={open} onOpenChange={onOpenChange}>
      {trigger !== undefined && <Command.Trigger render={trigger} />}
      <Command.Popup
        title="Search chats and actions"
        items={rows}
        value={query}
        onValueChange={(value) => setQuery(value)}
      >
        <Command.Input
          aria-label="Search"
          placeholder="Search chats and actions…"
          trailing={<Kbd keys={clientActionKeys(clientActions.search, mac)} variant="plain" />}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || !clearable) return;
            event.preventDefault();
            setQuery("");
          }}
        />
        <Tabs.Root
          variant="plain"
          value={tab}
          xstyle={[styles.tabsBar, hairline.blockEnd]}
          onValueChange={(value) => {
            if (amongOptions(value, TABS)) setTab(value);
          }}
        >
          <Tabs.List aria-label="Search categories" xstyle={styles.tabs}>
            {TABS.map((option) => (
              <Tabs.Tab key={option} value={option} variant="bare" xstyle={[text.base, styles.tab]}>
                {TAB_LABELS[option]}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs.Root>
        <div role="status" {...props(srOnly)}>
          {`${String(rows.length)} ${rows.length === 1 ? "result" : "results"}`}
        </div>
        <Command.List aria-label={TAB_LABELS[tab]}>
          <Command.Empty aria-busy={loading}>{emptyMessage()}</Command.Empty>
          {actionsFirst ? actionGroup : chatGroup}
          {actionsFirst ? chatGroup : actionGroup}
        </Command.List>
        <Command.Footer />
      </Command.Popup>
    </Command.Root>
  );
}
