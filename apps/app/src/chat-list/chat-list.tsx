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
import { AccountFooter } from "./account-footer.tsx";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import { ChatsSection } from "./chats-section.tsx";
import { SidebarContent } from "./content.tsx";
import type { SettingsNavigationSlot } from "./content.tsx";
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
import { moveSidebarFocus } from "./navigation.ts";
import { NeighbourWarm } from "./rows.tsx";
import { SearchPalette } from "./search-palette.tsx";

export function ChatList({
  renderSettingsNavigation,
}: {
  readonly renderSettingsNavigation: SettingsNavigationSlot;
}): ReactElement {
  return (
    <aside {...props(styles.rail)}>
      <ChatCardGroup placement="row">
        <SidebarContent renderSettingsNavigation={renderSettingsNavigation}>
          <WarmNeighbours />
          <div {...props(styles.primaryActions)}>
            <NewChatRow />
            <SearchRow />
            <CustomizeRow />
            <SettingsRow />
          </div>
          <div data-nyte-scrollport onKeyDown={moveSidebarFocus} {...props(styles.scroll)}>
            <ProjectsSection />
            <PinnedSection />
            <ChatsSection />
          </div>
        </SidebarContent>
      </ChatCardGroup>
      <AccountFooter />
    </aside>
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
    <Row
      variant="nav"
      selected={current}
      aria-current={current ? "page" : undefined}
      xstyle={styles.navRow}
      onClick={() => windowTabs.newChat()}
    >
      <Row.Leading xstyle={styles.navLeading}>
        <Icon name={actionIcons[clientActions.newChat.id]} size="sm" />
      </Row.Leading>
      <Row.Label>New Chat</Row.Label>
      <span {...props(styles.shortcutSlot)}>
        <Kbd keys={clientActionKeys(clientActions.newChat, mac)} />
      </span>
    </Row>
  );
}

function SearchRow(): ReactElement {
  const open = useOverlays().search;
  const listed = useListedChats();
  const workspace = useHostState().data.workspace;
  const mac = nyte.platform === "darwin";

  return (
    <SearchPalette
      open={open}
      recentSessions={listed?.map(({ session }) => session)}
      onOpenChange={shellActions.setSearchOpen}
      onOpenSession={(sessionId) => windowTabs.openChat(sessionId, "permanent")}
      home={workspace !== undefined}
      trigger={
        <Row variant="nav" xstyle={styles.navRow}>
          <Row.Leading xstyle={styles.navLeading}>
            <Icon name={actionIcons[clientActions.search.id]} size="sm" />
          </Row.Leading>
          <Row.Label>Search</Row.Label>
          <span {...props(styles.shortcutSlot)}>
            <Kbd keys={clientActionKeys(clientActions.search, mac)} />
          </span>
        </Row>
      }
    />
  );
}

function CustomizeRow(): ReactElement {
  const page = useStagePage();
  const paneChatId = usePaneChatId();
  const current = page?.kind === "customize";

  return (
    <Row
      variant="nav"
      selected={current}
      aria-haspopup="dialog"
      aria-current={current ? "page" : undefined}
      xstyle={styles.navRow}
      onClick={() => shellActions.openCustomize(paneChatId)}
    >
      <Row.Leading xstyle={styles.navLeading}>
        <Icon name={actionIcons[clientActions.customize.id]} size="sm" />
      </Row.Leading>
      <Row.Label>Customize</Row.Label>
    </Row>
  );
}

function SettingsRow(): ReactElement {
  const mac = nyte.platform === "darwin";

  return (
    <Row
      variant="nav"
      data-sidebar-return
      aria-keyshortcuts={clientActionAriaShortcut(clientActions.settings, mac)}
      render={
        <Link
          to="/settings/$section"
          params={{ section: firstSettingsSection() }}
          preload="render"
        />
      }
      xstyle={styles.navRow}
    >
      <Row.Leading xstyle={styles.navLeading}>
        <Icon name={actionIcons[clientActions.settings.id]} size="sm" />
      </Row.Leading>
      <Row.Label>Settings</Row.Label>
      <Icon name="chevron-right" size="sm" />
    </Row>
  );
}
