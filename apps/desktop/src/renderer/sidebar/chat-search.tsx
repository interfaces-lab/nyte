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
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import {
  backgroundByParent,
  chatDisplayTitle,
  formatTimeAgo,
  parseTimestampMs,
  rowMark,
  taskStateForChat,
} from "@nyte-ai/sdk/view";
import { useNowMinute } from "../lib/use-now-minute.ts";
import type { OpenSection } from "../settings/sections.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import { chatSearchStyles as styles } from "./chat-search.stylex.ts";
import { useWarmAtRest } from "./use-warm-at-rest.ts";

const SEARCH_TABS = ["all", "chats", "actions", "settings"] as const;

export type ChatSearchTab = (typeof SEARCH_TABS)[number];

const TAB_LABELS = {
  all: "All",
  chats: "Chats",
  actions: "Actions",
  settings: "Settings",
} as const satisfies Readonly<Record<ChatSearchTab, string>>;

interface SearchEntry {
  readonly key: string;
  readonly label: string;
  readonly keywords: string;
  readonly icon: IconName;
  readonly group: "actions" | "settings";
  readonly shortcut: readonly string[];
}

/** A row that runs and closes search, or one that shows the designs in its place. */
export type ChatSearchAction =
  | (SearchEntry & { readonly kind: "run"; readonly run: () => void })
  | (SearchEntry & { readonly kind: "designs" });

type SearchPage =
  | { readonly kind: "search" }
  | { readonly kind: "designs"; readonly query: string };

/** The designs Switch Design lists, the one in use, and what switches to another. A design's stylesheet draws its swatch on `[data-design-swatch]`. */
export interface SearchDesigns {
  readonly names: readonly string[];
  readonly current: string;
  readonly onSwitch: (name: string) => void;
}

export interface ChatSearchProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly chats: readonly ChatsRow[];
  readonly findChats?: (query: string) => Promise<readonly ChatsRow[]>;
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly jobChatIds?: ReadonlySet<IdChat>;
  readonly mac: boolean;
  readonly onSelectChat: (chatId: IdChat) => void;
  readonly onWarmChat?: (chatId: IdChat) => void;
  readonly onNewChat: () => void;
  readonly onOpenFolder: () => void;
  readonly onOpenSettings?: (page?: OpenSection) => void;
  readonly onOpenCustomize?: () => void;
  readonly onRestartOnboarding?: () => void;
  readonly designs?: SearchDesigns;
}

function normalizeQuery(value: string): string {
  return value.trim().normalize("NFC").toLocaleLowerCase();
}

function matchesSearchWords(fields: readonly string[], query: string): boolean {
  const needle = normalizeQuery(query);
  if (needle.length === 0) return true;
  const haystack = normalizeQuery(fields.join(" "));
  return needle.split(/\s+/u).every((word) => haystack.includes(word));
}

function rankLabel(label: string, query: string): 0 | 1 | 2 {
  const normalizedLabel = normalizeQuery(label);
  const needle = normalizeQuery(query);
  if (needle.length === 0 || normalizedLabel.startsWith(needle)) return 0;
  return normalizedLabel.includes(needle) ? 1 : 2;
}

function primaryShortcut(key: string, mac: boolean): readonly string[] {
  return [mac ? "⌘" : "Ctrl", key];
}

export function buildSearchActions({
  mac,
  onNewChat,
  onOpenFolder,
  onOpenSettings,
  onOpenCustomize,
  onRestartOnboarding,
  designs,
}: {
  readonly mac: boolean;
  readonly onNewChat: () => void;
  readonly onOpenFolder: () => void;
  readonly onOpenSettings?: (page?: OpenSection) => void;
  readonly onOpenCustomize?: () => void;
  readonly onRestartOnboarding?: () => void;
  readonly designs?: readonly string[];
}): readonly ChatSearchAction[] {
  const actions: ChatSearchAction[] = [
    {
      kind: "run",
      key: "new-chat",
      label: "New Chat",
      keywords: "start create conversation session",
      icon: "new-chat",
      group: "actions",
      shortcut: primaryShortcut("N", mac),
      run: onNewChat,
    },
    {
      kind: "run",
      key: "open-folder",
      label: "Open Folder…",
      keywords: "workspace directory choose",
      icon: "folder-open",
      group: "actions",
      shortcut: primaryShortcut("O", mac),
      run: onOpenFolder,
    },
  ];

  if (onRestartOnboarding !== undefined) {
    actions.push({
      kind: "run",
      key: "restart-onboarding",
      label: "Restart Onboarding",
      keywords: "welcome setup first run import chats theme look",
      icon: "sparkle",
      group: "actions",
      shortcut: [],
      run: onRestartOnboarding,
    });
  }

  if (onOpenSettings !== undefined) {
    const page = (
      key: string,
      label: string,
      keywords: string,
      icon: IconName,
      to: OpenSection,
    ): ChatSearchAction => ({
      kind: "run",
      key,
      label,
      keywords,
      icon,
      group: "settings",
      shortcut: [],
      run: () => onOpenSettings(to),
    });

    actions.push(
      {
        kind: "run",
        key: "settings",
        label: "Settings",
        keywords: "preferences configuration",
        icon: "settings",
        group: "settings",
        shortcut: primaryShortcut(",", mac),
        run: () => onOpenSettings(),
      },
      page(
        "appearance-settings",
        "Appearance",
        "theme color interface font",
        "canvas-grid",
        "appearance",
      ),
      page(
        "providers-settings",
        "Providers",
        "api key sign in anthropic openai default reasoning",
        "box-3d",
        "providers",
      ),
      page(
        "server-settings",
        "Server",
        "remote access tailscale pair device iphone address hostname",
        "server",
        "server",
      ),
      page("usage-settings", "Usage", "tokens cost spend billing limits", "trending", "usage"),
    );
  }

  if (onOpenCustomize !== undefined) {
    actions.push({
      kind: "run",
      key: "customize-settings",
      label: "Customize",
      keywords: "agents skills rules mcp",
      icon: "customize",
      group: "settings",
      shortcut: [],
      run: onOpenCustomize,
    });
  }

  if (designs !== undefined) {
    actions.push({
      kind: "designs",
      key: "switch-design",
      label: "Switch Design…",
      keywords: `frontend style theme ${designs.join(" ")}`,
      icon: "layers",
      group: "actions",
      shortcut: [],
    });
  }

  return actions;
}

export function filterSearchChats(chats: readonly ChatsRow[], query: string): readonly ChatsRow[] {
  const navigable = chats.filter((chat) => chat.parent === undefined && chat.archived !== true);
  if (query.trim().length === 0) return navigable;

  return navigable
    .filter((chat) => matchesSearchWords([chatDisplayTitle(chat), chat.folder ?? ""], query))
    .toSorted(
      (left, right) =>
        rankLabel(chatDisplayTitle(left), query) - rankLabel(chatDisplayTitle(right), query),
    );
}

interface FoundChats {
  readonly query: string;
  readonly rows: readonly ChatsRow[];
}

const NOTHING_FOUND: FoundChats = { query: "", rows: [] };

const FIND_AFTER_MS = 150;

export function mergeFoundChats(
  loaded: readonly ChatsRow[],
  found: FoundChats,
  needle: string,
): readonly ChatsRow[] {
  if (needle === "" || found.query !== needle) return loaded;
  const held = new Set(loaded.map((chat) => chat.id));

  return [...loaded, ...found.rows.filter((chat) => !held.has(chat.id))];
}

export function filterSearchActions(
  actions: readonly ChatSearchAction[],
  tab: ChatSearchTab,
  query: string,
): readonly ChatSearchAction[] {
  if (tab === "chats") return [];
  const filtered = actions.filter(
    (action) =>
      (tab === "all" || tab === action.group) &&
      matchesSearchWords([action.label, action.keywords, action.group], query),
  );
  if (query.trim().length === 0) return filtered;

  return filtered.toSorted(
    (left, right) => rankLabel(left.label, query) - rankLabel(right.label, query),
  );
}

function emptySearchMessage(tab: ChatSearchTab, needle: string, mac: boolean): string {
  if (needle.length === 0) return "No chats yet";

  const missed = {
    all: `Nothing matches "${needle}".`,
    chats: `No chats match "${needle}".`,
    actions: `No actions match "${needle}".`,
    settings: `No settings match "${needle}".`,
  }[tab];

  return `${missed} Press ${mac ? "Return" : "Enter"} to clear the search.`;
}

export function ChatSearch({ open, onOpenChange, ...palette }: ChatSearchProps): ReactElement {
  const [shown, setShown] = useState(open);

  if (open && !shown) setShown(true);

  return (
    <Command.Root
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(opened) => {
        if (!opened) setShown(false);
      }}
    >
      {shown && <SearchPalette onClose={() => onOpenChange(false)} {...palette} />}
    </Command.Root>
  );
}

function SearchPalette({
  onClose,
  chats,
  findChats,
  blockedChatIds,
  jobChatIds,
  mac,
  onSelectChat,
  onWarmChat,
  onNewChat,
  onOpenFolder,
  onOpenSettings,
  onOpenCustomize,
  onRestartOnboarding,
  designs,
}: Omit<ChatSearchProps, "open" | "onOpenChange"> & {
  readonly onClose: () => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<ChatSearchTab>("all");
  const [page, setPage] = useState<SearchPage>({ kind: "search" });
  const now = useNowMinute();
  const warming = useWarmAtRest(onWarmChat);

  const needle = query.trim();
  const includeChats = tab === "all" || tab === "chats";
  const [found, setFound] = useState<FoundChats>(NOTHING_FOUND);
  const loaded = filterSearchChats(chats, query);
  const shownChats = includeChats ? mergeFoundChats(loaded, found, needle) : [];
  const searching = includeChats && findChats !== undefined && found.query !== needle;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- asks the server for the chats the sidebar hasn't loaded, once the typing rests
  useEffect(() => {
    if (findChats === undefined || needle === "") return undefined;
    let current = true;
    const timer = setTimeout(() => {
      findChats(needle).then(
        (rows) => {
          if (current) setFound({ query: needle, rows });
        },
        () => {
          if (current) setFound({ query: needle, rows: [] });
        },
      );
    }, FIND_AFTER_MS);

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [findChats, needle]);

  if (page.kind === "designs" && designs !== undefined) {
    const names = designs.names.filter((name) => matchesSearchWords([name], page.query));

    return (
      <Command.Popup
        title="Switch design"
        items={names}
        value={page.query}
        onValueChange={(next) => setPage({ kind: "designs", query: next })}
      >
        <Command.Input
          aria-label="Switch design"
          placeholder="Switch to…"
          onKeyDown={(event) => {
            if (event.key === "Backspace" && page.query === "") setPage({ kind: "search" });
          }}
        />
        <Command.List aria-label="Designs">
          <Command.Empty>{`No design matches "${page.query.trim()}".`}</Command.Empty>
          {names.length > 0 && (
            <Command.Group heading="Design">
              {names.map((name) => (
                <Command.Item
                  key={name}
                  value={name}
                  leading={<span data-design-swatch={name} />}
                  meta={name === designs.current ? "Current" : undefined}
                  onClick={() => {
                    onClose();
                    designs.onSwitch(name);
                  }}
                >
                  {name}
                </Command.Item>
              ))}
            </Command.Group>
          )}
        </Command.List>
        <Command.Footer />
      </Command.Popup>
    );
  }

  const background = backgroundByParent(chats, blockedChatIds);

  const allActions = buildSearchActions({
    mac,
    onNewChat,
    onOpenFolder,
    onOpenSettings,
    onOpenCustomize,
    onRestartOnboarding,
    designs: designs?.names,
  });
  const shownActions = filterSearchActions(allActions, tab, query);

  const [bestAction] = shownActions;
  const actionsFirst =
    needle.length > 0 &&
    bestAction !== undefined &&
    rankLabel(bestAction.label, query) <
      Math.min(...shownChats.map((chat) => rankLabel(chatDisplayTitle(chat), query)));

  const chatIds = shownChats.map((chat) => chat.id);
  const actionKeys = shownActions.map((action) => action.key);
  const rows = actionsFirst ? [...actionKeys, ...chatIds] : [...chatIds, ...actionKeys];
  const clearable = rows.length === 0 && needle.length > 0;

  const runAndClose = (action: () => void): void => {
    onClose();
    action();
  };

  const chatGroup = shownChats.length > 0 && (
    <Command.Group heading={needle.length > 0 ? "Chats" : "Recent chats"}>
      {shownChats.map((chat) => (
        <Command.Item
          key={chat.id}
          value={chat.id}
          leading={
            <TaskMark
              state={rowMark(
                taskStateForChat(chat, blockedChatIds, jobChatIds),
                background.get(chat.id),
              )}
              unread={chat.unread === true}
            />
          }
          meta={
            <span {...props(styles.chatLine, styles.age)}>
              {chat.archived === true && "Archived · "}
              {formatTimeAgo(parseTimestampMs(chat.updated_at), now)}
            </span>
          }
          onClick={() => runAndClose(() => onSelectChat(chat.id))}
        >
          <span {...props(styles.chatLine)}>{chatDisplayTitle(chat)}</span>
        </Command.Item>
      ))}
    </Command.Group>
  );

  const actionGroup = shownActions.length > 0 && (
    <Command.Group heading={tab === "all" ? "Actions" : TAB_LABELS[tab]}>
      {shownActions.map((action) => (
        <Command.Item
          key={action.key}
          value={action.key}
          leading={<Icon name={action.icon} size="md" />}
          shortcut={action.shortcut}
          onClick={() => {
            if (action.kind === "designs") setPage({ kind: "designs", query: "" });
            else runAndClose(action.run);
          }}
        >
          {action.label}
        </Command.Item>
      ))}
    </Command.Group>
  );

  return (
    <Command.Popup
      title="Search chats and actions"
      items={rows}
      value={query}
      onValueChange={setQuery}
      onItemHighlighted={(row) => {
        const chat = shownChats.find((each) => each.id === row);
        if (chat === undefined) warming.leave();
        else warming.rest(chat.id);
      }}
    >
      <Command.Input
        aria-label="Search"
        placeholder="Search chats and actions…"
        trailing={<Kbd keys={primaryShortcut("K", mac)} variant="plain" />}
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
          const parsed = SEARCH_TABS.find((option) => option === value);
          if (parsed !== undefined) setTab(parsed);
        }}
      >
        <Tabs.List aria-label="Search categories" xstyle={styles.tabs}>
          {SEARCH_TABS.map((option) => (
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
        <Command.Empty>
          {searching && needle !== "" ? "Searching…" : emptySearchMessage(tab, needle, mac)}
        </Command.Empty>
        {actionsFirst ? actionGroup : chatGroup}
        {actionsFirst ? chatGroup : actionGroup}
      </Command.List>
      <Command.Footer />
    </Command.Popup>
  );
}
