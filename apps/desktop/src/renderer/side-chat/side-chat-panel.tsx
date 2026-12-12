import { create, props } from "@stylexjs/stylex";
import { Fragment, use, useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@nyte-ai/ui/menu";
import { Spinner } from "@nyte-ai/ui/spinner";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { addToChat } from "../composer/add-to-chat.ts";
import { Composer } from "../composer/composer.tsx";
import type { ComposerFocus } from "../composer/composer.tsx";
import type { ComposerDocumentState } from "../composer/draft-document.ts";
import { useTurnsFeed } from "../feeds/use-feed.ts";
import { conversation } from "../theme/schema.stylex.ts";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import {
  focusChat,
  receiveChatFocus,
  receiveSideChatFocus,
  SIDE_CHAT_PANEL,
  sideChatHasFocus,
  toggleSideChat,
  togglesSideChat,
} from "./side-chat-focus.ts";
import {
  archiveSideChat,
  askOnTheSide,
  markSideChatRead,
  showSideChat,
  SideChatHostContext,
  sideChatExcerpt,
  startSideChat,
  useShownSideChat,
  useSideChats,
} from "./side-chats.ts";
import type { SideChatHost } from "./side-chats.ts";
import type { SideChatShown } from "./side-chat-state.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";

const styles = create({
  panel: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  toolbar: { paddingInlineStart: space.s3 },
  title: { flex: 1, minWidth: 0, color: role.contentPrimary },
  body: { position: "relative", display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  message: { margin: 0, padding: space.s4, color: role.contentSecondary },
  first: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "flex-end",
    flex: 1,
    minWidth: 0,
  },
  about: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    width: `min(${conversation.measure}, 100%)`,
    marginInline: "auto",
    paddingInline: conversation.gutter,
    paddingBlockEnd: space.s3,
    boxSizing: "border-box",
  },
  region: {
    width: `min(${conversation.measure}, 100%)`,
    marginInline: "auto",
    paddingInline: conversation.gutter,
    paddingBottom: `calc(${control.heightXs} + ${space.s0_5} * 2 + ${space.px} * 2)`,
    boxSizing: "border-box",
  },
  note: { margin: 0, color: role.contentSecondary },
  error: { margin: 0, color: role.contentAccent },
  starting: { display: "flex", alignItems: "center", gap: space.s2, color: role.contentTertiary },
});

/** The Side Chat tab: the side chats of the chat on screen. */
export function SideChatPanel({ visible }: { readonly visible: boolean }): ReactElement {
  const host = use(SideChatHostContext);
  const input = useRef<ComposerFocus | null>(null);

  return (
    <section aria-label="Side Chat" {...SIDE_CHAT_PANEL} {...props(styles.panel)}>
      {visible && <ReceiveFocus input={input} />}
      {host === undefined ? (
        <p {...props(text.base, styles.message)}>Open a chat to ask on the side.</p>
      ) : (
        <SideChats key={host.parent} host={host} visible={visible} inputRef={input} />
      )}
    </section>
  );
}

/**
 * The chat on screen's side chat keys: ⌘J on a Mac, Ctrl+J elsewhere, shows its side chat or
 * returns to the chat from it, whose composer takes the focus back.
 */
export function SideChatKeys({
  folder,
  inputRef,
  mac,
}: {
  readonly folder: WorkbenchViewKey;
  readonly inputRef: RefObject<ComposerFocus | null> | undefined;
  readonly mac: boolean;
}): null {
  const toggle = useEffectEvent((event: KeyboardEvent) => {
    if (!togglesSideChat(event, mac)) return;
    event.preventDefault();
    toggleSideChat(folder);
  });

  useMountEffect(() => {
    const listener = (event: KeyboardEvent): void => toggle(event);
    const stopReceiving = receiveChatFocus(() => inputRef?.current?.focus({ preventScroll: true }));
    window.addEventListener("keydown", listener);

    return () => {
      stopReceiving();
      window.removeEventListener("keydown", listener);
    };
  });

  return null;
}

function FocusOnShow({ input }: { readonly input: RefObject<ComposerFocus | null> }): null {
  useMountEffect(() => {
    const frame = requestAnimationFrame(() => {
      const focused = document.activeElement;

      if (focused === null || focused === document.body || sideChatHasFocus()) {
        input.current?.focus({ preventScroll: true });
      }
    });

    return () => cancelAnimationFrame(frame);
  });

  return null;
}

function ReceiveFocus({ input }: { readonly input: RefObject<ComposerFocus | null> }): null {
  useMountEffect(() =>
    receiveSideChatFocus(() => {
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    }),
  );

  return null;
}

interface SideChatsProps {
  readonly host: SideChatHost;
  readonly visible: boolean;
  readonly inputRef: RefObject<ComposerFocus | null>;
}

function SideChats({ host, visible, inputRef }: SideChatsProps): ReactElement {
  const { parent, connection } = host;
  const sides = useSideChats(parent);
  const shown = useShownSideChat(parent, sides);
  const chat = shown.kind === "chat" ? sides.find((side) => side.id === shown.id) : undefined;
  const title = shown.kind === "starting" ? shown.question : sideTitle(chat, "New side chat");
  const unseen = visible && chat?.unread === true ? chat.id : undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a reply that lands while the side chat is on show is read, as the server keeps it
  useEffect(() => {
    if (unseen !== undefined) markSideChatRead(connection, parent, unseen).catch(() => undefined);
  }, [connection, parent, unseen]);

  return (
    <>
      <div {...props(workbenchStyles.toolbar, hairline.blockEnd, styles.toolbar)}>
        <span {...props(text.base, truncate, styles.title)}>{title}</span>
        <Menu>
          <MenuTrigger
            render={<Button iconOnly icon="chevron-up-down" aria-label="Side Chats" />}
          />
          <MenuContent align="end">
            {sides.map((side) => (
              <MenuItem
                key={side.id}
                icon={side.id === chat?.id ? "checkmark" : "bubble-question"}
                onClick={() => showSideChat(parent, side.id)}
              >
                {sideTitle(side, "Side chat")}
              </MenuItem>
            ))}
            {sides.length > 0 && <MenuSeparator />}
            <MenuItem icon="plus" onClick={() => void askOnTheSide(host, "")}>
              New Side Chat
            </MenuItem>
          </MenuContent>
        </Menu>
        {chat !== undefined && (
          <>
            <AddToChat host={host} chat={chat.id} title={title} />
            <Button
              iconOnly
              icon="archive"
              aria-label="Archive Side Chat"
              onClick={() => void archiveSideChat(connection, parent, chat.id)}
            />
          </>
        )}
      </div>
      <div {...props(styles.body)}>
        {shown.kind === "chat" ? (
          visible && (
            <Fragment key={shown.id}>
              <host.Conversation chat={shown.id} inputRef={inputRef} />
              <FocusOnShow input={inputRef} />
            </Fragment>
          )
        ) : (
          <FirstQuestion
            key={shown.kind === "new" ? shown.id : shown.kind}
            host={host}
            shown={shown}
            inputRef={inputRef}
          />
        )}
      </div>
    </>
  );
}

function FirstQuestion({
  host,
  shown,
  inputRef,
}: {
  readonly host: SideChatHost;
  readonly shown: Exclude<SideChatShown, { readonly kind: "chat" }>;
  readonly inputRef: RefObject<ComposerFocus | null>;
}): ReactElement {
  const starting = shown.kind === "starting";

  const [draft, setDraft] = useState<ComposerDocumentState>({
    text: shown.question,
    selectionStart: shown.question.length,
    selectionEnd: shown.question.length,
  });

  return (
    <div {...props(styles.first)}>
      <div {...props(styles.about)}>
        {starting ? (
          <span {...props(text.sm, styles.starting)}>
            <Spinner />
            Starting the side chat
          </span>
        ) : (
          <p {...props(text.sm, styles.note)}>
            Ask about this chat while it works. Side chats read and search, but don't edit files.
          </p>
        )}
        {shown.kind === "new" && shown.error !== null && (
          <p role="alert" {...props(text.sm, styles.error)}>
            {shown.error}
          </p>
        )}
      </div>
      <div {...props(styles.region)}>
        <Composer
          variant="side-chat"
          document={draft}
          onDocumentChange={setDraft}
          onSubmit={(submission) =>
            startSideChat(host.connection, host.parent, submission.text.trim())
          }
          placeholder="Ask on the side"
          disabled={starting}
          inputRef={inputRef}
        />
      </div>
    </div>
  );
}

function AddToChat({
  host,
  chat,
  title,
}: {
  readonly host: SideChatHost;
  readonly chat: IdChat;
  readonly title: string;
}): ReactElement {
  const feed = useTurnsFeed(host.connection, chat);
  const turns = feed.status === "ready" ? feed.data.turns : [];
  const replied = turns.some((turn) => turn.answer !== undefined);

  return (
    <Button
      disabled={!replied}
      disabledReason="Available after a reply."
      onClick={() => {
        if (addToChat({ reference: sideChatExcerpt(chat, title, turns) })) focusChat();
      }}
    >
      Add to Chat
    </Button>
  );
}

function sideTitle(chat: ChatsRow | undefined, fallback: string): string {
  return chat === undefined || chat.title === "" ? fallback : chat.title;
}
