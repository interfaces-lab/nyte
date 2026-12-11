import type { IdChat } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import { useRequiredChatListContext } from "./context.ts";
import { WorkspaceControls } from "./filter.tsx";
import { ChatsList, FolderList, ListedRows, WorkspaceRow } from "./lists.tsx";
import { chatUnread, folderView, localChats, sessionsForNavigation } from "./session-view.ts";
import type { SessionPlace } from "./session-view.ts";

export function ChatsSection(): ReactElement {
  const {
    flat,
    view,
    setView,
    homeVisible,
    setHomeVisible,
    groups,
    entries,
    hold,
    unreachableNotice,
    onOpenFolder,
    setFolded,
  } = useRequiredChatListContext();

  const collectionId = useId();
  const listId = useId();
  const [expanded, setExpanded] = useState(true);
  const label = flat ? "Chats" : "Workspaces";

  const unreachable = groups !== undefined ? undefined : unreachableNotice;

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
            onHomeVisibleChange={setHomeVisible}
            filterDisabled={groups === undefined}
            onChange={setView}
            onOpenFolder={onOpenFolder}
            onCollapseAll={() =>
              flat
                ? setExpanded(false)
                : setFolded(entries.map((entry) => (entry.kind === "home" ? null : entry.id)))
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
            <WorkspaceFolders listId={listId} />
          )}
        </Collapsible.Panel>
      </Collapsible.Root>
    </section>
  );
}

function WorkspaceFolders({ listId }: { readonly listId: string }): ReactElement {
  const {
    entries,
    groups,
    openWorkspaceId,
    selectedChatId,
    folded,
    setFolded,
    view,
    viewContext,
    setHomeVisible,
    onNewChat,
    onMarkRead,
    onArchiveChat,
    onArchiveChats,
    onRemoveWorkspace,
  } = useRequiredChatListContext();
  const now = useNowMinute();
  const confirmationReturnRef = useRef<HTMLButtonElement>(null);

  const [removeStatus, setRemoveStatus] = useState<"idle" | "pending" | "busy" | "error">("idle");

  const [archiveAllDialog] = useState(() =>
    createConfirmHandle<{
      readonly workspaceName: string;
      readonly chatIds: readonly IdChat[];
    }>(),
  );
  const [removeDialog] = useState(() =>
    createConfirmHandle<{ readonly workspaceId: string; readonly name: string }>(),
  );

  const setExpanded = (workspace: string | null, expanded: boolean): void => {
    setFolded([
      ...folded.filter((candidate) => candidate !== workspace),
      ...(expanded ? [] : [workspace]),
    ]);
  };

  const newWorkspaceChat = (place: SessionPlace): void => {
    setExpanded(place.workspace, true);
    onNewChat({ folder: place.path });
  };

  const archiveMany = (chatIds: readonly IdChat[]): void => {
    if (onArchiveChats !== undefined) {
      onArchiveChats(chatIds, true);

      return;
    }
    for (const chatId of chatIds) onArchiveChat?.(chatId, true);
  };

  return (
    <>
      {entries.map((entry) => {
        const place: SessionPlace =
          entry.kind === "home"
            ? { workspace: null, path: null }
            : { workspace: entry.id, path: entry.path };

        const workspaceChats = groups === undefined ? undefined : localChats(groups, place.workspace);
        const name = entry.kind === "home" ? "Home" : entry.name;
        const available = entry.kind === "home" || entry.exists;
        const expanded = !folded.includes(place.workspace);

        const kept =
          expanded || workspaceChats === undefined
            ? undefined
            : folderView(workspaceChats, view, now, viewContext)
                .flatMap((group) => group.chats)
                .find((chat) => chat.id === selectedChatId);

        const unreadHere = sessionsForNavigation(workspaceChats ?? []).flatMap((chat) =>
          chatUnread(chat) ? [chat.id] : [],
        );

        return (
          <WorkspaceRow
            key={entry.kind === "home" ? "home" : entry.id}
            name={name}
            path={entry.kind === "home" ? name : entry.path}
            available={available}
            active={place.workspace === openWorkspaceId}
            expanded={expanded}
            onExpandedChange={(next) => setExpanded(place.workspace, next)}
            onNewChat={available ? () => newWorkspaceChat(place) : undefined}
            onMarkAllRead={
              unreadHere.length === 0 || onMarkRead === undefined
                ? undefined
                : () => onMarkRead(unreadHere)
            }
            onArchiveAll={
              workspaceChats === undefined ||
              (onArchiveChats === undefined && onArchiveChat === undefined)
                ? undefined
                : () =>
                    archiveAllDialog.openWithPayload({
                      workspaceName: name,
                      chatIds: sessionsForNavigation(workspaceChats).map((chat) => chat.id),
                    })
            }
            onRemove={
              entry.kind === "home"
                ? () => setHomeVisible(false)
                : () => {
                    setRemoveStatus("idle");
                    removeDialog.openWithPayload({ workspaceId: entry.id, name });
                  }
            }
            retained={kept && <ListedRows rows={[{ place, chat: kept }]} />}
          >
            <FolderList
              listId={`${listId}-${encodeURIComponent(`local:${place.workspace ?? "home"}`)}`}
              place={place}
              chats={
                kept === undefined
                  ? workspaceChats
                  : workspaceChats?.filter((chat) => chat !== kept)
              }
              open={place.workspace === openWorkspaceId}
            />
          </WorkspaceRow>
        );
      })}
      <ConfirmDialog handle={archiveAllDialog} finalFocus={confirmationReturnRef}>
        {({ workspaceName, chatIds }) => ({
          title: `Archive All Chats in ${workspaceName}`,
          description: "Open chats move to the archive. You can restore any of them later.",
          confirmLabel: `Archive All Chats in ${workspaceName}`,
          onConfirm: () => {
            archiveAllDialog.close();
            archiveMany(chatIds);
          },
        })}
      </ConfirmDialog>
      <ConfirmDialog
        handle={removeDialog}
        pending={removeStatus === "pending"}
        error={
          removeStatus === "busy"
            ? "A chat in this folder is still working. Stop it, then try again."
            : removeStatus === "error"
              ? "Couldn't remove this folder. Try again."
              : undefined
        }
        finalFocus={confirmationReturnRef}
      >
        {({ workspaceId, name }) => ({
          title: `Remove ${name}`,
          description:
            "Every chat in this folder is deleted, archived ones too. This can't be undone. The files on disk stay.",
          confirmLabel: "Remove Folder and Chats",
          onConfirm: () => {
            if (onRemoveWorkspace === undefined) {
              removeDialog.close();

              return;
            }
            setRemoveStatus("pending");
            void Promise.resolve(onRemoveWorkspace(workspaceId))
              .then((outcome) => {
                if (outcome?.kind === "busy") {
                  setRemoveStatus("busy");
                } else {
                  setRemoveStatus("idle");
                  removeDialog.close();
                }
              })
              .catch(() => {
                setRemoveStatus("error");
              });
          },
        })}
      </ConfirmDialog>
    </>
  );
}
