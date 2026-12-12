import type { IdChat, IdWorkspace } from "@nyte-ai/sdk/server";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { preferences, useSetting } from "./sidebar-view.ts";
import { sidebarStyles as styles } from "./sidebar.stylex.ts";
import { WorkspaceControls } from "./filter.tsx";
import {
  useChatListContext,
  useSelectedChatId,
  useFlatList,
  useFolderEntries,
  useListedGroups,
  useOpenWorkspaceId,
  useShelfHold,
  useWorkspaceGroups,
} from "./hooks.ts";
import { ChatsList, FolderList, ListedRows, WorkspaceRow } from "./lists.tsx";
import { folderView, localSessions, sessionsForNavigation } from "@nyte-ai/sdk/view";
import type { SessionPlace } from "@nyte-ai/sdk/view";

export function ChatsSection({
  onOpenFolder,
}: {
  readonly onOpenFolder: () => void;
}): ReactElement {
  const collectionId = useId();
  const listId = useId();
  const flat = useFlatList();
  const view = useSetting(preferences.sidebarView);
  const homeVisible = useSetting(preferences.homeVisible);
  const groups = useWorkspaceGroups();
  const entries = useFolderEntries();
  const hold = useShelfHold();
  const openFolder = onOpenFolder;
  const [expanded, setExpanded] = useState(true);
  const label = flat ? "Chats" : "Workspaces";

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
          {flat ? (
            <ChatsList listId={`${listId}-chats`} hold={hold} />
          ) : (
            <WorkspaceFolders listId={listId} />
          )}
        </Collapsible.Panel>
      </Collapsible.Root>
    </section>
  );
}

function WorkspaceFolders({ listId }: { readonly listId: string }): ReactElement {
  const entries = useFolderEntries();
  const groups = useListedGroups();
  const openWorkspace = useOpenWorkspaceId();
  const selectedChatId = useSelectedChatId();
  const folded = useSetting(preferences.sidebarFolded);
  const view = useSetting(preferences.sidebarView);
  const list = useChatListContext();
  const chats = list.marks;
  const now = useNowMinute();
  const forgetWorkspace = useForgetWorkspace(list.onRemoveWorkspace);
  const confirmationReturnRef = useRef<HTMLButtonElement>(null);
  const folders = entries.filter((entry) => entry.kind === "workspace");

  const [archivingAll, setArchivingAll] = useState<{
    readonly workspaceName: string;
    readonly sessionIds: readonly IdChat[];
  }>();

  const [removing, setRemoving] = useState<{
    readonly workspace: IdWorkspace;
    readonly name: string;
  }>();

  const setExpanded = (workspace: IdWorkspace | null, expanded: boolean): void =>
    preferences.sidebarFolded.set([
      ...folded.filter((candidate) => candidate !== workspace),
      ...(expanded ? [] : [workspace]),
    ]);

  const newWorkspaceChat = (place: SessionPlace): void => {
    setExpanded(place.workspace, true);
    list.onNewChat(place.path);
  };

  return (
    <>
      {entries.map((entry) => {
        const place: SessionPlace =
          entry.kind === "home"
            ? { workspace: null, path: null }
            : { workspace: entry.id, path: entry.path };

        const sessions = groups === undefined ? undefined : localSessions(groups, place.workspace);
        const name = entry.kind === "home" ? "Home" : entry.name;
        const expanded = !folded.includes(place.workspace);

        const kept =
          expanded || sessions === undefined
            ? undefined
            : folderView(sessions, view, now, chats)
                .flatMap((group) => group.sessions)
                .find((session) => session.id === selectedChatId);

        const unreadHere = sessionsForNavigation(sessions ?? []).flatMap((session) =>
          session.unread === true ? [session.id] : [],
        );

        const position =
          entry.kind === "home" ? -1 : folders.findIndex((folder) => folder.id === entry.id);
        const neighbour = (step: number) => {
          const next = folders[position + step];
          return entry.kind === "workspace" &&
            next !== undefined &&
            (next.pinned === true) === (entry.pinned === true)
            ? () => list.onUpdateWorkspace(entry.id, { position: position + step })
            : undefined;
        };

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
              entry.kind === "home" || entry.available ? () => newWorkspaceChat(place) : undefined
            }
            onMarkAllRead={unreadHere.length === 0 ? undefined : () => list.onMarkRead(unreadHere)}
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
            arrange={
              entry.kind === "home"
                ? undefined
                : {
                    pinned: entry.pinned === true,
                    onPin: (pinned) => list.onUpdateWorkspace(entry.id, { pinned }),
                    onRename: (renamed) => list.onUpdateWorkspace(entry.id, { name: renamed }),
                    onMoveUp: neighbour(-1),
                    onMoveDown: neighbour(1),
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
              stored={entry.kind === "home" ? undefined : entry.chats}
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
          onClose={() => setArchivingAll(undefined)}
          onConfirm={() => {
            setArchivingAll(undefined);
            list.onArchiveAll(archivingAll.sessionIds);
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
          description="The folder leaves the sidebar. Its chats stay and move to Home, and the files on disk stay."
          confirmLabel="Remove Folder"
          onClose={() => setRemoving(undefined)}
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

interface ForgetWorkspace {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly data: { readonly kind: "ok" | "busy" } | undefined;
  readonly reset: () => void;
  readonly mutate: (
    workspace: IdWorkspace,
    options: { readonly onSuccess: (outcome: { readonly kind: "ok" | "busy" }) => void },
  ) => void;
}

function useForgetWorkspace(
  remove: (workspace: IdWorkspace) => Promise<"ok" | "busy">,
): ForgetWorkspace {
  const [state, setState] = useState<{
    readonly isPending: boolean;
    readonly isError: boolean;
    readonly data: { readonly kind: "ok" | "busy" } | undefined;
  }>({ isPending: false, isError: false, data: undefined });

  return {
    ...state,
    reset: () => setState({ isPending: false, isError: false, data: undefined }),
    mutate: (workspace, { onSuccess }) => {
      setState({ isPending: true, isError: false, data: undefined });
      remove(workspace).then(
        (kind) => {
          setState({ isPending: false, isError: false, data: { kind } });
          onSuccess({ kind });
        },
        () => setState({ isPending: false, isError: true, data: undefined }),
      );
    },
  };
}
