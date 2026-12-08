import { Icon } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Row } from "@nyte-ai/ui/row";
import { props } from "@stylexjs/stylex";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { ChatCardGroup } from "../components/chat-card.tsx";
import {
  clientActionAriaShortcut,
  clientActionKeys,
  clientActions,
} from "../contract/client-actions.ts";
import { nyte } from "../contract/nyte.ts";
import { useHostState } from "../data/host.ts";
import { actionIcons } from "../settings-sections/action-icons.ts";
import { firstSettingsSection } from "../settings-sections/sections.ts";
import { shellActions, useOverlays, useStagePage } from "../tabs/shell-state.ts";
import { windowTabs } from "../tabs/window-tabs.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import { ChatsSection } from "./chats-section.tsx";
import {
  useSelectedChatId,
  useDrafts,
  useFlatList,
  useFolderEntries,
  useListedChats,
  useNeighbourChats,
  useOpenWorkspaceId,
  usePaneChatId,
  useShowDrafts,
} from "./hooks.ts";
import { PinnedSection, ProjectsSection } from "./lists.tsx";
import { moveListFocus } from "./navigation.ts";
import { NeighbourWarm } from "./rows.tsx";
import { SearchPalette } from "./search-palette.tsx";

export function ChatList(): ReactElement {
  return (
    <ChatCardGroup placement="row">
      <WarmNeighbours />
      <div {...props(styles.primaryActions)}>
        <NewChatRow />
        <SearchRow />
        <CustomizeRow />
        <SettingsRow />
      </div>
      <div data-nyte-scrollport onKeyDown={moveListFocus} {...props(styles.scroll)}>
        <ProjectsSection />
        <PinnedSection />
        <ChatsSection />
      </div>
    </ChatCardGroup>
  );
}

function WarmNeighbours(): ReactElement | null {
  const selectedChatId = useSelectedChatId();
  const neighbours = useNeighbourChats();

  if (selectedChatId === undefined) return null;

  return (
    <NeighbourWarm
      key={[selectedChatId, ...neighbours].join(" ")}
      active={selectedChatId}
      neighbours={neighbours}
    />
  );
}

function NewChatRow(): ReactElement {
  const { drafts, activeDraftId } = useDrafts();
  const showDrafts = useShowDrafts();
  const flat = useFlatList();
  const entries = useFolderEntries();
  const openWorkspace = useOpenWorkspaceId();
  const paletteOpen = useOverlays().search;
  const mac = nyte.platform === "darwin";

  const listsDrafts =
    showDrafts &&
    (flat || entries.some((entry) => (entry.kind === "home" ? null : entry.id) === openWorkspace));

  const listed = listsDrafts && drafts.some((draft) => draft.id === activeDraftId);
  const current = activeDraftId !== undefined && !listed && !paletteOpen;

  return (
    <Row interactive selected={current} xstyle={styles.navRow}>
      <Row.Primary
        aria-current={current ? "page" : undefined}
        onClick={() => windowTabs.newChat()}
      >
        <Row.Leading xstyle={styles.navLeading}>
          <Icon name={actionIcons[clientActions.newChat.id]} size="sm" />
        </Row.Leading>
        <Row.Label>New Chat</Row.Label>
        <span {...props(styles.shortcutSlot)}>
          <Kbd keys={clientActionKeys(clientActions.newChat, mac)} />
        </span>
      </Row.Primary>
    </Row>
  );
}

function SearchRow(): ReactElement {
  const open = useOverlays().search;
  const listed = useListedChats();
  const workspace = useHostState().data.workspace;
  const mac = nyte.platform === "darwin";

  return (
    <Row interactive xstyle={styles.navRow}>
      <SearchPalette
        open={open}
        recentSessions={listed?.map(({ session }) => session)}
        onOpenChange={shellActions.setSearchOpen}
        onOpenSession={(sessionId) => windowTabs.openChat(sessionId, "permanent")}
        home={workspace !== undefined}
        trigger={
          <Row.Primary>
            <Row.Leading xstyle={styles.navLeading}>
              <Icon name={actionIcons[clientActions.search.id]} size="sm" />
            </Row.Leading>
            <Row.Label>Search</Row.Label>
            <span {...props(styles.shortcutSlot)}>
              <Kbd keys={clientActionKeys(clientActions.search, mac)} />
            </span>
          </Row.Primary>
        }
      />
    </Row>
  );
}

function CustomizeRow(): ReactElement {
  const page = useStagePage();
  const paneChatId = usePaneChatId();
  const current = page?.kind === "customize";

  return (
    <Row interactive selected={current} xstyle={styles.navRow}>
      <Row.Primary
        aria-haspopup="dialog"
        aria-current={current ? "page" : undefined}
        onClick={() => shellActions.openCustomize(paneChatId)}
      >
        <Row.Leading xstyle={styles.navLeading}>
          <Icon name={actionIcons[clientActions.customize.id]} size="sm" />
        </Row.Leading>
        <Row.Label>Customize</Row.Label>
      </Row.Primary>
    </Row>
  );
}

function SettingsRow(): ReactElement {
  const mac = nyte.platform === "darwin";

  return (
    <Row interactive xstyle={styles.navRow}>
      <Row.Primary
        data-sidebar-return
        aria-keyshortcuts={clientActionAriaShortcut(clientActions.settings, mac)}
        render={
          <Link
            to="/settings/$section"
            params={{ section: firstSettingsSection() }}
            preload="render"
          />
        }
      >
        <Row.Leading xstyle={styles.navLeading}>
          <Icon name={actionIcons[clientActions.settings.id]} size="sm" />
        </Row.Leading>
        <Row.Label>Settings</Row.Label>
        <Icon name="chevron-right" size="sm" />
      </Row.Primary>
    </Row>
  );
}
