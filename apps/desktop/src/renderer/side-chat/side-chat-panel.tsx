import { create, props } from "@stylexjs/stylex";
import { Fragment, use, useEffect, useEffectEvent, useRef } from "react";
import type { ReactElement, RefObject } from "react";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@nyte-ai/ui/menu";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { addToChat } from "../shared/add-to-chat.ts";
import type { ComposerFocus } from "../composer/composer.tsx";
import { useTurnsFeed } from "@nyte-ai/sdk/react";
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
  markSideChatRead,
  openNewSideChat,
  showSideChat,
  SideChatHostContext,
  sideChatExcerpt,
  useShownSideChat,
  useSideChats,
} from "./side-chats.ts";
import type { SideChatHost } from "./side-chats.ts";
import { FirstQuestion } from "./first-question.tsx";
import type { WorkbenchViewKey } from "../workbench/model.ts";

const styles = create({
  panel: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  toolbar: { paddingInlineStart: space.s3 },
  title: { flex: 1, minWidth: 0, color: role.contentPrimary },
  body: { position: "relative", display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  message: { margin: 0, padding: space.s4, color: role.contentSecondary },
});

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
            <MenuItem icon="plus" onClick={() => openNewSideChat(host)}>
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
