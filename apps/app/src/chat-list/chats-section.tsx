import type { SessionId, WorkspaceId } from "@nyte-ai/sdk";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useChats } from "../chats/index.ts";
import { nyte } from "../contract/nyte.ts";
import { useHostLink, useServerState } from "../data/host.ts";
import { readLinkNotices } from "../data/link-notices.ts";
import { sessionActions } from "../data/session-rows.ts";
import { localSessions } from "../data/session-list.ts";
import { folderName, useForgetWorkspace, useHomeWorkspace } from "../data/workspaces.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { activateWorkspace, folderPicker } from "../panes/open-workspace.tsx";
import { preferences, useSetting } from "../preferences/index.ts";
import { windowTabs } from "../tabs/window-tabs.ts";
import { chatWindow, useChatWindow } from "../window/index.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import { WorkspaceControls } from "./filter.tsx";
import {
  useSelectedChatId,
  useFlatList,
  useFolderEntries,
  useListedGroups,
  useOpenWorkspaceId,
  useShelfHold,
  useWorkspaceGroups,
} from "./hooks.ts";
import { ChatsList, FolderList, ListedRows, WorkspaceRow } from "./lists.tsx";
import { folderView, sessionsForNavigation } from "./session-view.ts";
import type { SessionPlace } from "./session-view.ts";

export function ChatsSection(): ReactElement {
  const collectionId = useId();
  const listId = useId();
  const flat = useFlatList();
  const view = useSetting(preferences.sidebarView);
  const homeVisible = useSetting(preferences.homeVisible);
  const groups = useWorkspaceGroups();
  const entries = useFolderEntries();
  const hold = useShelfHold();
  const link = useHostLink();
  const openFolder = folderPicker();
  const [expanded, setExpanded] = useState(true);
  const label = flat ? "Chats" : "Workspaces";

  const unreachable =
    groups !== undefined || link === undefined
      ? undefined
      : (readLinkNotices(link, false).sidebar ?? undefined);

  return (
    <section aria-label={label} {...props(styles.section)}>
      <Collapsible.Root
        open={expanded}
        onOpenChange={setExpanded}
        data-list-group=""
        {...props(styles.section)}
      >
        <div {...props(styles.sectionHeader)}>
          <Collapsible.Trigger
            data-list-header=""
            aria-controls={collectionId}
            xstyle={[styles.sectionToggle, focus.ringInset]}
          >
            <span {...props(truncate, styles.sectionLabel)}>{label}</span>
            <Collapsible.Chevron xstyle={styles.sectionChevron} />
          </Collapsible.Trigger>
          <WorkspaceControls
            value={view}
            homeVisible={homeVisible}
            onHomeVisibleChange={preferences.homeVisible.set}
            filterDisabled={groups === undefined}
            onChange={preferences.sidebarView.set}
            onOpenFolder={openFolder}
            onCollapseAll={() =>
              flat
                ? setExpanded(false)
                : preferences.sidebarFolded.set(
                    entries.map((entry) => (entry.kind === "home" ? null : entry.id)),
                  )
            }
          />
        </div>

        <Collapsible.Panel id={collectionId} {...props(styles.workspaceCollection)}>
          {unreachable !== undefined && (
            <div role="status" {...props(text.base, styles.quiet, styles.sessionQuiet)}>
              {unreachable}
            </div>
          )}
          {flat ? (
            <ChatsList listId={`${listId}-chats`} hold={hold} />
          ) : (
            <>
              <WorkspaceFolders listId={listId} />
              <CloudRow />
            </>
          )}
        </Collapsible.Panel>
      </Collapsible.Root>
    </section>
  );
}

function WorkspaceFolders({ listId }: { readonly listId: string }): ReactElement {
  const entries = useFolderEntries();
  const groups = useListedGroups();
  const home = useHomeWorkspace();
  const openWorkspace = useOpenWorkspaceId();
  const selectedChatId = useSelectedChatId();
  const folded = useSetting(preferences.sidebarFolded);
  const view = useSetting(preferences.sidebarView);
  const chats = useChats((directory) => directory);
  const unread = useChatWindow((snapshot) => snapshot.unread);
  const now = useNowMinute();
  const forgetWorkspace = useForgetWorkspace();
  const confirmationReturnRef = useRef<HTMLButtonElement>(null);

  const [archivingAll, setArchivingAll] = useState<{
    readonly workspaceName: string;
    readonly sessionIds: readonly SessionId[];
  }>();

  const [removing, setRemoving] = useState<{
    readonly workspace: WorkspaceId;
    readonly name: string;
  }>();

  const setExpanded = (workspace: WorkspaceId | null, expanded: boolean): void =>
    preferences.sidebarFolded.set([
      ...folded.filter((candidate) => candidate !== workspace),
      ...(expanded ? [] : [workspace]),
    ]);

  const newWorkspaceChat = async (place: SessionPlace): Promise<void> => {
    if (!(await activateWorkspace(place.path))) return;
    setExpanded(place.workspace, true);
    windowTabs.newChat({ folder: place.path });
  };

  return (
    <>
      {entries.map((entry) => {
        const place: SessionPlace =
          entry.kind === "home"
            ? { workspace: null, path: null }
            : { workspace: entry.id, path: entry.path };

        const sessions = groups === undefined ? undefined : localSessions(groups, place.workspace);
        const name = folderName(entry.kind === "home" ? undefined : entry, home);
        const expanded = !folded.includes(place.workspace);

        const kept =
          expanded || sessions === undefined
            ? undefined
            : folderView(sessions, view, now, chats, unread)
                .flatMap((group) => group.sessions)
                .find((session) => session.id === selectedChatId);

        const unreadHere = sessionsForNavigation(sessions ?? []).flatMap((session) =>
          unread.has(session.id) ? [session.id] : [],
        );

        return (
          <WorkspaceRow
            key={entry.kind === "home" ? "home" : entry.id}
            name={name}
            path={entry.kind === "home" ? name : entry.path}
            available={entry.kind === "home" || entry.available}
            active={place.workspace === openWorkspace}
            expanded={expanded}
            onExpandedChange={(next) => setExpanded(place.workspace, next)}
            onNewChat={
              entry.kind === "home" || entry.available
                ? () => void newWorkspaceChat(place)
                : undefined
            }
            onMarkAllRead={
              unreadHere.length === 0 ? undefined : () => chatWindow.markRead(unreadHere)
            }
            onArchiveAll={
              sessions === undefined
                ? undefined
                : () =>
                    setArchivingAll({
                      workspaceName: name,
                      sessionIds: sessionsForNavigation(sessions).map((session) => session.id),
                    })
            }
            onRemove={
              entry.kind === "home"
                ? () => preferences.homeVisible.set(false)
                : () => {
                    forgetWorkspace.reset();
                    setRemoving({ workspace: entry.id, name });
                  }
            }
            retained={kept && <ListedRows rows={[{ place, session: kept }]} />}
          >
            <FolderList
              listId={`${listId}-${encodeURIComponent(`local:${place.workspace ?? "home"}`)}`}
              place={place}
              sessions={
                kept === undefined ? sessions : sessions?.filter((session) => session !== kept)
              }
              open={place.workspace === openWorkspace}
            />
          </WorkspaceRow>
        );
      })}
      {archivingAll !== undefined && (
        <ConfirmDialog
          open
          pending={false}
          error={undefined}
          finalFocus={confirmationReturnRef}
          title={`Archive All Chats in ${archivingAll.workspaceName}`}
          description="Open chats move to the archive. You can restore any of them later."
          confirmLabel={`Archive All Chats in ${archivingAll.workspaceName}`}
          pendingLabel="Archiving chats…"
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setArchivingAll(undefined);
          }}
          onConfirm={() => {
            setArchivingAll(undefined);
            sessionActions.archive(archivingAll.sessionIds, true);
          }}
        />
      )}
      {removing !== undefined && (
        <ConfirmDialog
          open
          pending={forgetWorkspace.isPending}
          error={
            forgetWorkspace.data?.kind === "busy"
              ? "A chat in this folder is still working. Stop it, then try again."
              : forgetWorkspace.isError
                ? "Couldn't remove this folder. Try again."
                : undefined
          }
          finalFocus={confirmationReturnRef}
          title={`Remove ${removing.name}`}
          description="Every chat in this folder is deleted, archived ones too. This can't be undone. The files on disk stay."
          confirmLabel="Remove Folder and Chats"
          pendingLabel="Removing chats…"
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setRemoving(undefined);
          }}
          onConfirm={() =>
            forgetWorkspace.mutate(removing.workspace, {
              onSuccess: (outcome) => {
                if (outcome.kind !== "busy") setRemoving(undefined);
              },
            })
          }
        />
      )}
    </>
  );
}

function CloudRow(): ReactElement | null {
  const server = useServerState();
  const [collapsed, setCollapsed] = useState(false);

  if (server.data === undefined || server.data.kind !== "unavailable") return null;

  return (
    <WorkspaceRow
      name="Cloud"
      path={server.data.baseUrl}
      available={false}
      unavailableDetail="server unavailable"
      active={false}
      expanded={!collapsed}
      onExpandedChange={(next) => setCollapsed(!next)}
      onNewChat={undefined}
      onArchiveAll={undefined}
      onRemove={() => void nyte.host.server.disconnect()}
    >
      <div role="status" {...props(text.base, styles.quiet, styles.sessionQuiet)}>
        {server.data.problem.message}
      </div>
    </WorkspaceRow>
  );
}
