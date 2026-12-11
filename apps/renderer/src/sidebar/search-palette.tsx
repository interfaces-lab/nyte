import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { TaskMark } from "../components/task-mark.tsx";
import { chatDisplayTitle, taskStateForChat } from "../feeds/types.ts";
import { formatTimeAgo } from "../lib/format.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { labelRank, matchesWords } from "./palette-match.ts";
import { paletteTabStyles as styles } from "./palette-tabs.stylex.ts";
import {
  amongOptions,
  chatUnread,
  chatUpdatedAtMs,
  sessionsForNavigation,
} from "./session-view.ts";

const TABS = ["all", "agents", "actions", "settings"] as const;

type PaletteTab = (typeof TABS)[number];

export interface PaletteAction {
  readonly key: string;
  readonly label: string;
  readonly keywords: string;
  readonly icon: IconName;
  readonly group: "actions" | "settings";
  readonly shortcut: readonly string[];
  readonly run: () => void;
}

export interface SearchPaletteProps {
  /** The control that opens it. Without one, only its key and `open` do. */
  readonly trigger?: ReactElement;
  readonly open: boolean;
  readonly recentChats: readonly ChatsRow[] | undefined;
  readonly allChats?: readonly ChatsRow[];
  readonly searchResults?: readonly ChatsRow[];
  readonly searchLoading?: boolean;
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly onQueryChange?: (query: string) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenChat: (chatId: IdChat) => void;
  /** Whether Open Home is listed: a window that shows one folder's chats leaves it out. */
  readonly home: boolean;
  readonly mac?: boolean;
  readonly actions?: readonly PaletteAction[];
  readonly onNewChat?: () => void;
  readonly onOpenFolder?: () => void;
  readonly onOpenHome?: () => void;
  readonly onOpenSettings?: (section?: string) => void;
  readonly onOpenCustomize?: () => void;
  readonly onReloadWindow?: () => void;
  readonly onToggleSideChat?: () => void;
}

const TAB_LABELS = {
  all: "All",
  agents: "Chats",
  actions: "Actions",
  settings: "Settings",
} as const satisfies Readonly<Record<PaletteTab, string>>;

function primaryKeys(key: string, mac: boolean, shift = false): readonly string[] {
  const primary = mac ? "⌘" : "Ctrl";
  const shiftKey = mac ? "⇧" : "Shift";

  return shift ? [shiftKey, primary, key] : [primary, key];
}

function buildDefaultActions({
  mac,
  home,
  onNewChat,
  onOpenFolder,
  onOpenHome,
  onOpenSettings,
  onOpenCustomize,
  onReloadWindow,
  onToggleSideChat,
}: {
  readonly mac: boolean;
  readonly home: boolean;
  readonly onNewChat?: () => void;
  readonly onOpenFolder?: () => void;
  readonly onOpenHome?: () => void;
  readonly onOpenSettings?: (section?: string) => void;
  readonly onOpenCustomize?: () => void;
  readonly onReloadWindow?: () => void;
  readonly onToggleSideChat?: () => void;
}): readonly PaletteAction[] {
  const list: PaletteAction[] = [];

  if (onNewChat !== undefined) {
    list.push({
      key: "new-chat",
      label: "New Chat",
      keywords: "start create conversation session",
      icon: "new-chat",
      group: "actions",
      shortcut: primaryKeys("N", mac),
      run: onNewChat,
    });
  }

  if (onOpenFolder !== undefined) {
    list.push({
      key: "open-folder",
      label: "Open Folder…",
      keywords: "workspace directory choose",
      icon: "folder-open",
      group: "actions",
      shortcut: primaryKeys("O", mac),
      run: onOpenFolder,
    });
  }

  if (home && onOpenHome !== undefined) {
    list.push({
      key: "open-home",
      label: "Open Home",
      keywords: "workspace activate",
      icon: "folder",
      group: "actions",
      shortcut: [],
      run: onOpenHome,
    });
  }

  if (onOpenSettings !== undefined) {
    list.push(
      {
        key: "general-settings",
        label: "General Settings",
        keywords: "preferences configuration",
        icon: "settings",
        group: "settings",
        shortcut: [],
        run: () => onOpenSettings("general"),
      },
      {
        key: "appearance-settings",
        label: "Appearance",
        keywords: "theme color interface",
        icon: "canvas-grid",
        group: "settings",
        shortcut: [],
        run: () => onOpenSettings("appearance"),
      },
      {
        key: "model-settings",
        label: "Providers",
        keywords: "providers api key sign in anthropic openai default reasoning",
        icon: "box-3d",
        group: "settings",
        shortcut: [],
        run: () => onOpenSettings("providers"),
      },
      {
        key: "profile-settings",
        label: "Profile",
        keywords: "account github nyte email login sign in remote access",
        icon: "user",
        group: "settings",
        shortcut: [],
        run: () => onOpenSettings("profile"),
      },
    );
  }

  if (onOpenCustomize !== undefined) {
    list.push({
      key: "customize-settings",
      label: "Customize",
      keywords: "agents skills rules mcp",
      icon: "customize",
      group: "settings",
      shortcut: [],
      run: onOpenCustomize,
    });
  }

  if (onReloadWindow !== undefined) {
    list.push({
      key: "reload-window",
      label: "Reload Window",
      keywords: "refresh restart",
      icon: "refresh",
      group: "actions",
      shortcut: primaryKeys("R", mac, true),
      run: onReloadWindow,
    });
  }

  if (onToggleSideChat !== undefined) {
    list.push({
      key: "side-chat",
      label: "Toggle Side Chat",
      keywords: "ask question aside sidechat",
      icon: "bubble-question",
      group: "actions",
      shortcut: primaryKeys("J", mac),
      run: onToggleSideChat,
    });
  }

  return list;
}

function ChatGroup({
  heading,
  chats,
  blockedChatIds,
  onOpen,
}: {
  readonly heading: string;
  readonly chats: readonly ChatsRow[];
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly onOpen: (chatId: IdChat) => void;
}): ReactElement {
  const now = useNowMinute();

  return (
    <Command.Group heading={heading}>
      {chats.map((chat) => (
        <Command.Item
          key={chat.id}
          value={chat.id}
          leading={
            <TaskMark state={taskStateForChat(chat, blockedChatIds)} unread={chatUnread(chat)} />
          }
          meta={formatTimeAgo(chatUpdatedAtMs(chat), now)}
          onClick={() => onOpen(chat.id)}
        >
          {chatDisplayTitle(chat)}
        </Command.Item>
      ))}
    </Command.Group>
  );
}

export function filterPaletteChats(
  chats: readonly ChatsRow[],
  query: string,
  remote: readonly ChatsRow[] = [],
): readonly ChatsRow[] {
  const navigation = sessionsForNavigation(chats);
  if (query.trim() === "") return navigation;

  const matches = new Map<IdChat, ChatsRow>();
  for (const chat of navigation) {
    if (matchesWords([chatDisplayTitle(chat), chat.folder ?? ""], query)) {
      matches.set(chat.id, chat);
    }
  }
  for (const chat of sessionsForNavigation(remote)) {
    if (!matches.has(chat.id)) matches.set(chat.id, chat);
  }
  return [...matches.values()].toSorted(
    (left, right) =>
      labelRank(chatDisplayTitle(left), query) - labelRank(chatDisplayTitle(right), query),
  );
}

export function SearchPalette({
  trigger,
  open,
  recentChats,
  allChats,
  searchResults,
  searchLoading = false,
  blockedChatIds,
  onQueryChange,
  onOpenChange,
  onOpenChat,
  home,
  mac: macProp,
  actions: actionsProp,
  onNewChat,
  onOpenFolder,
  onOpenHome,
  onOpenSettings,
  onOpenCustomize,
  onReloadWindow,
  onToggleSideChat,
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

  const mac = macProp ?? getShellBridge().platform === "darwin";
  const needle = query.trim();
  const includesAgents = tab === "all" || tab === "agents";
  const searchingAgents = includesAgents && needle !== "";

  const chats = searchingAgents
    ? filterPaletteChats(allChats ?? recentChats ?? [], query, searchResults)
    : (recentChats ?? []);

  const actions =
    actionsProp ??
    buildDefaultActions({
      mac,
      home,
      onNewChat,
      onOpenFolder,
      onOpenHome,
      onOpenSettings,
      onOpenCustomize,
      onReloadWindow,
      onToggleSideChat,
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

  const shownChats = includesAgents ? chats : [];
  const [bestAction] = visibleActions;

  const actionsFirst =
    bestAction !== undefined &&
    labelRank(bestAction.label, query) <
      Math.min(...shownChats.map((chat) => labelRank(chatDisplayTitle(chat), query)));

  const chatRows = shownChats.map((chat) => chat.id);
  const actionRows = visibleActions.map((action) => action.key);
  const rows = actionsFirst ? [...actionRows, ...chatRows] : [...chatRows, ...actionRows];

  const run = (action: () => void): void => {
    onOpenChange(false);
    action();
  };

  const loading =
    includesAgents &&
    (searchingAgents
      ? searchLoading ||
        (searchResults === undefined && allChats === undefined && recentChats === undefined)
      : recentChats === undefined);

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

  const chatGroup = shownChats.length > 0 && (
    <ChatGroup
      heading={searchingAgents ? "Chats" : "Recent chats"}
      chats={shownChats}
      blockedChatIds={blockedChatIds}
      onOpen={(chatId) => run(() => onOpenChat(chatId))}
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

  const updateQuery = (next: string): void => {
    setQuery(next);
    onQueryChange?.(next);
  };

  return (
    <Command.Root open={open} onOpenChange={onOpenChange}>
      {trigger !== undefined && <Command.Trigger render={trigger} />}
      <Command.Popup
        title="Search chats and actions"
        items={rows}
        value={query}
        onValueChange={updateQuery}
      >
        <Command.Input
          aria-label="Search"
          placeholder="Search chats and actions…"
          trailing={<Kbd keys={primaryKeys("K", mac)} variant="plain" />}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || !clearable) return;
            event.preventDefault();
            updateQuery("");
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
