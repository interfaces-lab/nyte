import type { ChatsRow, IdWorkspace } from "@nyte-ai/sdk/server";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { toast } from "@nyte-ai/ui/toast";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { preferences } from "./sidebar-view.ts";
import { confirmations } from "../lib/confirmations.ts";
import { usePersisted } from "../lib/persisted.ts";
import { sidebarStyles as styles } from "../chrome/sidebar.stylex.ts";
import { WorkspaceControls } from "./filter.tsx";
import { useChatListContext, useFlatList } from "./hooks.ts";
import { ChatsList, FolderList, StatusList, WorkspaceRow } from "./lists.tsx";
import {
  chatDisplayTitle,
  groupByWorkspace,
  localSessions,
  sessionsForNavigation,
  taskEnded,
} from "@nyte-ai/sdk/view";
import type { ChatMarks, SessionPlace } from "@nyte-ai/sdk/view";
import { errorMessage } from "../../shared/error-message.ts";

export function ChatsSection({
  onOpenFolder,
}: {
  readonly onOpenFolder: () => void;
}): ReactElement {
  const collectionId = useId();
  const listId = useId();
  const flat = useFlatList();
  const view = usePersisted(preferences.sidebarView);
  const homeVisible = usePersisted(preferences.homeVisible);
  const byStatus = usePersisted(preferences.byStatus);
  const { entries, roots, rowStatus } = useChatListContext();
  const openFolder = onOpenFolder;
  const [expanded, setExpanded] = useState(true);
  const label = byStatus ? "Status" : flat ? "Chats" : "Projects";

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
            byStatus={byStatus}
            needing={roots.filter((chat) => rowStatus(chat) === "needs-you").length}
            onByStatusChange={preferences.byStatus.set}
            value={view}
            homeVisible={homeVisible}
            onHomeVisibleChange={preferences.homeVisible.set}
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
          {byStatus ? (
            <StatusList listId={`${listId}-status`} />
          ) : flat ? (
            <ChatsList listId={`${listId}-chats`} />
          ) : (
            <WorkspaceFolders listId={listId} />
          )}
        </Collapsible.Panel>
      </Collapsible.Root>
    </section>
  );
}

const FOLDER_BUSY =
  "A chat in this folder, or a subagent it started, is still working. Stop each one in its chat, then try again.";

const NAMED_CHATS = 3;

export function archiveText(chats: readonly ChatsRow[], marks: ChatMarks): string {
  const pinned = chats.filter((chat) => chat.pinned === true).length;
  const working = chats.filter((chat) => !taskEnded(marks(chat))).map(chatDisplayTitle);
  const named = working.slice(0, NAMED_CHATS).map((title) => `“${title}”`);
  const rest = working.length - named.length;
  const count =
    chats.length === 1 ? "This archives 1 chat" : `This archives ${String(chats.length)} chats`;

  return [
    pinned === 0 || chats.length === 1
      ? `${count}.`
      : `${count}, ${String(pinned)} of them pinned.`,
    ...(working.length === 0
      ? []
      : [
          `Still working, and going on when archived: ${[
            ...named,
            ...(rest === 0 ? [] : [`${String(rest)} more`]),
          ].join(", ")}.`,
        ]),
  ].join(" ");
}

function WorkspaceFolders({ listId }: { readonly listId: string }): ReactElement {
  const list = useChatListContext();
  const { entries, groups, openWorkspace } = list;
  const folded = usePersisted(preferences.sidebarFolded);
  const forgetWorkspace = useForgetWorkspace(list.onRemoveWorkspace);
  const confirmationReturnRef = useRef<HTMLButtonElement>(null);
  const folders = entries.filter((entry) => entry.kind === "workspace");

  const [archiving, setArchiving] = useState<{
    readonly name: string;
    readonly chats: readonly ChatsRow[];
  }>();

  const archiveFolder = (place: SessionPlace, name: string): void => {
    list.readAll().then(
      (all) => {
        const chats = sessionsForNavigation(
          localSessions(groupByWorkspace(all, folders), place.workspace) ?? [],
        );

        if (chats.length > 0) setArchiving({ name, chats });
      },
      (cause: unknown) =>
        toast.add({
          type: "error",
          title: `Couldn't read the chats in ${name}`,
          description: errorMessage(cause),
        }),
    );
  };

  const hideHome = (): void => {
    const id = "home-hidden";

    preferences.homeVisible.set(false);
    toast.add({
      id,
      type: "success",
      title: "Home hidden",
      description: "Show it again from Show in the sidebar's menu.",
      actionProps: {
        children: "Undo",
        onClick: () => {
          preferences.homeVisible.set(true);
          toast.close(id);
        },
      },
    });
  };

  const showMovedChats = (workspace: IdWorkspace): void => {
    const stored = folders.find((folder) => folder.id === workspace)?.chats ?? 0;

    if (stored > 0 || (localSessions(groups, workspace)?.length ?? 0) > 0) {
      preferences.homeVisible.set(true);
    }
  };

  const [removing, setRemoving] = useState<{
    readonly workspace: IdWorkspace;
    readonly name: string;
  }>();

  const setExpanded = (workspace: IdWorkspace | null, expanded: boolean): void =>
    preferences.sidebarFolded.set([
      ...folded.filter((candidate) => candidate !== workspace),
      ...(expanded ? [] : [workspace]),
    ]);

  const removeFolder = (workspace: IdWorkspace, name: string): void => {
    if (confirmations.removeFolder.get()) {
      forgetWorkspace.reset();
      setRemoving({ workspace, name });

      return;
    }

    const failed = (description: string): void => {
      toast.add({ type: "error", title: `Couldn't remove ${name}`, description });
    };

    list.onRemoveWorkspace(workspace).then(
      (kind) => {
        if (kind === "busy") failed(FOLDER_BUSY);
        else showMovedChats(workspace);
      },
      (cause: unknown) => failed(errorMessage(cause)),
    );
  };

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

        const sessions = localSessions(groups, place.workspace);
        const name = entry.kind === "home" ? "Home" : entry.name;
        const expanded = !folded.includes(place.workspace);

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
            onArchiveAll={sessions === undefined ? undefined : () => archiveFolder(place, name)}
            {...(entry.kind === "home"
              ? { onHide: hideHome }
              : { onRemove: () => removeFolder(entry.id, name) })}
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
          >
            <FolderList
              listId={`${listId}-${encodeURIComponent(`local:${place.workspace ?? "home"}`)}`}
              place={place}
              sessions={sessions}
              expanded={expanded}
              stored={entry.kind === "home" ? undefined : entry.chats}
            />
          </WorkspaceRow>
        );
      })}
      {archiving !== undefined && (
        <ConfirmDialog
          open
          finalFocus={confirmationReturnRef}
          title={`Archive the chats in ${archiving.name}?`}
          description={archiveText(archiving.chats, list.marks)}
          confirmLabel={
            archiving.chats.length === 1
              ? "Archive Chat"
              : `Archive ${String(archiving.chats.length)} Chats`
          }
          onClose={() => setArchiving(undefined)}
          onConfirm={() => {
            setArchiving(undefined);
            list.onArchiveAll(archiving.chats.map((chat) => chat.id));
          }}
        />
      )}
      {removing !== undefined && (
        <ConfirmDialog
          open
          pending={forgetWorkspace.isPending}
          error={
            forgetWorkspace.data?.kind === "busy"
              ? FOLDER_BUSY
              : forgetWorkspace.isError
                ? "Couldn't remove this folder. Try again."
                : undefined
          }
          finalFocus={confirmationReturnRef}
          title={`Remove ${removing.name}?`}
          description="The folder leaves the sidebar. Its chats stay and move to Home, and the files on disk stay."
          confirmLabel="Remove Folder"
          onDontAskAgain={() => confirmations.removeFolder.set(false)}
          onClose={() => setRemoving(undefined)}
          onConfirm={() =>
            forgetWorkspace.mutate(removing.workspace, {
              onSuccess: (outcome) => {
                if (outcome.kind === "busy") return;
                setRemoving(undefined);
                showMovedChats(removing.workspace);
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
