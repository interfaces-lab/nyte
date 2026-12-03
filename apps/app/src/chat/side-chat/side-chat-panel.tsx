import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { SessionId, SessionInfo } from "@nyte-ai/sdk";
import { showsText } from "@nyte-ai/plugin/client/presentation";
import { Button } from "@nyte-ai/ui/button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@nyte-ai/ui/menu";
import { Spinner } from "@nyte-ai/ui/spinner";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import {
  focusChat,
  focusSideChat,
  receiveSideChatFocus,
  SIDE_CHAT_PANEL,
  sideChatHasFocus,
} from "../../commands/side-chat.ts";
import { chatStore } from "../../data/chat-store.ts";
import { useSessionRow } from "../../data/session-rows.ts";
import { useWatchSelect } from "../../data/watch-store.ts";
import type { ComposerDocumentState } from "../../panes/composer-document.ts";
import type { PaneId } from "../../panes/layout.ts";
import { usePaneLayout } from "../../panes/pane-context.tsx";
import { activeSelection, focusedChat, sameSelection } from "../../panes/pane-layout.ts";
import { addToChat, ADD_TO_CHAT_LABEL } from "../../references/add-to-chat.ts";
import { conversation } from "../../theme/schema.stylex.ts";
import type { SideChatShown } from "../../window/index.ts";
import { workbenchStyles } from "../../workbench/workbench.stylex.ts";
import type { ComposerEditorHandle } from "../composer/composer-editor.tsx";
import { ComposerFrame } from "../composer/composer-frame.tsx";
import type {
  ComposerMentionFiles,
  ComposerSuggestionCatalog,
} from "../composer/composer-suggestions.tsx";
import { composerStyles } from "../composer/composer.stylex.ts";
import { SessionConversation } from "../session-conversation.tsx";
import {
  archiveSideChat,
  openSideChat,
  showSideChat,
  sideChatExcerpt,
  startSideChat,
  useShownSideChat,
  useSideChats,
} from "./side-chats.ts";

const NO_SUGGESTIONS: ComposerSuggestionCatalog = {
  status: "ready",
  data: { commands: [], skills: [] },
};

const NO_FILES: ComposerMentionFiles = { status: "ready", data: [] };

const styles = create({
  panel: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  toolbar: { paddingInlineStart: space.s3 },
  title: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: role.contentPrimary,
  },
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
  },
  note: { margin: 0, color: role.contentSecondary },
  error: { margin: 0, color: role.contentAccent },
  starting: { display: "flex", alignItems: "center", gap: space.s2, color: role.contentTertiary },
});

type AttachInput = (handle: ComposerEditorHandle | null) => void;

/** The Side Chat tab: the side chats of the chat in focus. `active` says its workbench view is the one on screen. */
export function SideChatPanel({
  visible,
  active,
}: {
  readonly visible: boolean;
  readonly active: boolean;
}): ReactElement {
  const pane = usePaneLayout((layout) => focusedChat(layout)?.pane);
  const selection = usePaneLayout(activeSelection, sameSelection);
  const input = useRef<ComposerEditorHandle | null>(null);

  const attachInput: AttachInput = (handle) => {
    input.current = handle;

    if (handle !== null) requestAnimationFrame(() => keepFocus(handle));
  };

  return (
    <section aria-label="Side Chat" {...SIDE_CHAT_PANEL} {...props(styles.panel)}>
      {active && <ReceiveFocus input={input} />}
      {active && pane !== undefined && selection.kind === "session" ? (
        <ParentPanel
          key={selection.sessionId}
          parent={selection.sessionId}
          paneId={pane}
          visible={visible}
          inputRef={attachInput}
        />
      ) : (
        <p {...props(text.base, styles.message)}>Open a chat to ask on the side.</p>
      )}
    </section>
  );
}

function keepFocus(handle: ComposerEditorHandle): void {
  const focused = document.activeElement;

  if (focused !== null && focused !== document.body && !sideChatHasFocus()) return;

  handle.focus({ preventScroll: true });
}

function ReceiveFocus({ input }: { readonly input: RefObject<ComposerEditorHandle | null> }): null {
  useMountEffect(() =>
    receiveSideChatFocus(() => {
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    }),
  );

  return null;
}

interface ParentPanelProps {
  readonly parent: SessionId;
  readonly paneId: PaneId;
  readonly visible: boolean;
  readonly inputRef: AttachInput;
}

function ParentPanel(panel: ParentPanelProps): ReactElement {
  const side = useSessionRow(panel.parent, (session) => session.side === true);

  return side === true ? (
    <p {...props(text.base, styles.message)}>Side chats can't start side chats.</p>
  ) : (
    <SideChats {...panel} />
  );
}

function SideChats({ parent, paneId, visible, inputRef }: ParentPanelProps): ReactElement {
  const sides = useSideChats(parent);
  const shown = useShownSideChat(parent, sides);
  const chat = shown.kind === "chat" ? sides.find((side) => side.id === shown.id) : undefined;
  const title = shown.kind === "starting" ? shown.question : (chat?.name ?? "New side chat");

  return (
    <>
      <div {...props(workbenchStyles.toolbar, hairline.blockEnd, styles.toolbar)}>
        <span {...props(text.base, styles.title)}>{title}</span>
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
                {side.name ?? "Side chat"}
              </MenuItem>
            ))}
            {sides.length > 0 && <MenuSeparator />}
            <MenuItem
              icon="plus"
              onClick={() => {
                void openSideChat(parent, "");
                focusSideChat();
              }}
            >
              New Side Chat
            </MenuItem>
          </MenuContent>
        </Menu>
        {chat !== undefined && <AddToChat chat={chat} title={title} />}
        {chat !== undefined && (
          <Button
            iconOnly
            icon="archive"
            aria-label="Archive Side Chat"
            onClick={() => void archiveSideChat(parent, chat.id)}
          />
        )}
      </div>
      <div {...props(styles.body)}>
        {shown.kind === "chat" ? (
          visible && (
            <SessionConversation
              key={shown.id}
              presentation="side"
              paneId={paneId}
              sessionId={shown.id}
              inputRef={inputRef}
            />
          )
        ) : (
          <FirstQuestion
            key={shown.kind === "new" ? shown.id : shown.kind}
            parent={parent}
            shown={shown}
            inputRef={inputRef}
          />
        )}
      </div>
    </>
  );
}

function FirstQuestion({
  parent,
  shown,
  inputRef,
}: {
  readonly parent: SessionId;
  readonly shown: Exclude<SideChatShown, { readonly kind: "chat" }>;
  readonly inputRef: AttachInput;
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
      <div {...props(composerStyles.region, composerStyles.regionSideChat)}>
        <ComposerFrame
          surface="side-chat"
          document={draft}
          onDocumentChange={setDraft}
          onSubmit={(submission) => startSideChat(parent, submission.text.trim())}
          placeholder="Ask on the side"
          disabled={starting}
          suggestionCatalog={NO_SUGGESTIONS}
          mentionFiles={NO_FILES}
          inputRef={inputRef}
        />
      </div>
    </div>
  );
}

function AddToChat({
  chat,
  title,
}: {
  readonly chat: SessionInfo;
  readonly title: string;
}): ReactElement {
  const store = chatStore(chat.id);
  const replied = useWatchSelect(store, (state) => state.value?.messages.some(showsText) === true);

  return (
    <Button
      disabled={!replied}
      disabledReason="Available after a reply."
      onClick={() => {
        if (addToChat({ reference: sideChatExcerpt(chat.id, title, store.value) })) focusChat();
      }}
    >
      {ADD_TO_CHAT_LABEL}
    </Button>
  );
}
