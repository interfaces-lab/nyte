import { router } from "expo-router";
import { randomUUID } from "expo-crypto";
import { setStringAsync } from "expo-clipboard";
import type { SFSymbol } from "expo-symbols";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat, IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import { stopParams, takenBack } from "@nyte-ai/sdk/view";
import { openTextEdit, returnToDraft } from "../composer/drafts.ts";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { discardAttachment } from "../media/files-picker.ts";
import { localCopies } from "../media/staged-message.ts";
import type { KeyValue } from "../store/saved.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { useChatPresentation, useChatStructure } from "./active-chat.tsx";
import type { TranscriptRow } from "./transcript-items.ts";

type UserRow = Extract<TranscriptRow, { kind: "user" }>;

const STALE_INBOX = "This chat is still updating.";

/** One thing the person can do to a message, from its long press or VoiceOver's actions. */
export interface MessageChoice {
  /** A stable key for the choice, such as `copy` or `send-now`. */
  readonly name: string;
  /** The menu item's title. */
  readonly label: string;
  /** The SF Symbol drawn beside the label. */
  readonly systemImage: SFSymbol;
  /** Set when the choice deletes something, so the menu draws it in red. */
  readonly destructive?: true;
  readonly run: () => void;
}

/**
 * What the person can do to one of their messages, by where it stands. A sent one opens in the
 * composer to edit, which goes on from there as a new branch. One waiting in the server's inbox
 * can go now, open in the composer to edit, move ahead in the queue or be removed. When it waits
 * to join the running turn, Send Now stops that run, and whatever the stop takes back returns to
 * the draft. One still in this iPhone's outbox can be removed, or, once refused, taken back into
 * the draft. The inbox's choices need the server and its current inbox, not the one kept from the
 * last visit. The rest work while the server is away.
 */
export function useMessageChoices(row: UserRow): readonly MessageChoice[] {
  const chat = useChatPresentation();
  const { store } = useHost();
  const { connection } = chat;
  const { activeRun } = useChatStructure();

  const refusal = chat.away ?? (chat.fresh ? undefined : STALE_INBOX);
  const whenCurrent = (failure: string, run: () => void) => () => {
    if (refusal !== undefined) {
      haptic("error");
      toast.error(failure, refusal);

      return;
    }
    run();
  };
  const onServer = (failure: string, call: () => Promise<unknown>) =>
    whenCurrent(failure, () => {
      call().catch((cause: unknown) => toast.error(failure, describeError(cause)));
    });

  const copy: readonly MessageChoice[] =
    row.text === ""
      ? []
      : [
          {
            name: "copy",
            label: "Copy Message",
            systemImage: "doc.on.doc",
            run: () => void setStringAsync(row.text),
          },
        ];

  switch (row.waiting) {
    case undefined:
      return [
        ...copy,
        ...(row.delivery.kind === "sent"
          ? [
              {
                name: "edit",
                label: "Edit Message",
                systemImage: "pencil" as const,
                run: () =>
                  openTextEdit(store.records, chat.chat, {
                    kind: "sent",
                    entry: row.entry,
                    text: row.text,
                    files: row.files,
                  }),
              },
            ]
          : []),
      ];
    case "inbox":
      return inboxChoices(
        row,
        chat.chat,
        activeRun,
        connection,
        store.records,
        onServer,
        whenCurrent,
        copy,
      );
    case "outbox":
      return outboxChoices(row, chat.chat, connection, store.records, copy);
    default: {
      const exhaustive: never = row.waiting;

      return exhaustive;
    }
  }
}

function inboxChoices(
  row: UserRow,
  chat: IdChat,
  run: ChatsRunView | undefined,
  connection: Connection,
  records: KeyValue,
  onServer: (failure: string, call: () => Promise<unknown>) => () => void,
  whenCurrent: (failure: string, run: () => void) => () => void,
  copy: readonly MessageChoice[],
): readonly MessageChoice[] {
  const waits = row.delivery.kind === "queued" || row.delivery.kind === "held";
  const item: StoreItem = {
    id: row.entry,
    delivery: "queue",
    text: row.text,
    files: [...row.files],
  };
  const sendNow =
    row.delivery.kind === "held"
      ? onServer("Couldn't send", () => connection.call("inbox.deliver", { chat }))
      : row.delivery.kind === "queued"
        ? onServer("Couldn't send", () =>
            connection.call("inbox.edit", { chat, item: row.entry, delivery: "steer" }),
          )
        : row.delivery.kind === "joining" && run !== undefined
          ? onServer("Couldn't send", async () => {
              const back = takenBack(await connection.call("runs.stop", stopParams(chat, run)));

              if (back !== undefined) returnToDraft(records, chat, back.text);
            })
          : undefined;
  const before = row.queuedBefore;

  return [
    ...(sendNow === undefined
      ? []
      : [
          { name: "send-now", label: "Send Now", systemImage: "paperplane" as const, run: sendNow },
        ]),
    ...(waits
      ? [
          {
            name: "edit",
            label: "Edit Message",
            systemImage: "pencil" as const,
            run: whenCurrent("Couldn't edit", () =>
              openTextEdit(records, chat, { kind: "queued", item }),
            ),
          },
        ]
      : []),
    ...(before === undefined
      ? []
      : [
          {
            name: "move-up",
            label: "Move Up",
            systemImage: "arrow.up" as const,
            run: onServer("Couldn't move", () =>
              connection.call("inbox.move", { chat, item: row.entry, before }),
            ),
          },
        ]),
    ...copy,
    {
      name: "remove",
      label: "Remove",
      systemImage: "trash" as const,
      destructive: true as const,
      run: onServer("Couldn't remove", () =>
        connection.call("inbox.remove", { chat, item: row.entry }),
      ),
    },
  ];
}

function outboxChoices(
  row: UserRow,
  chat: IdChat,
  connection: Connection,
  records: KeyValue,
  copy: readonly MessageChoice[],
): readonly MessageChoice[] {
  const discard = (): boolean => {
    const unsent = connection.outbox.get().find((message) => message.id === row.entry);

    connection.outbox.discard(row.entry);
    for (const uri of localCopies(unsent?.files)) discardAttachment(uri);
    if (unsent?.create === undefined) return false;
    router.back();

    return true;
  };

  return [
    ...(row.delivery.kind === "refused"
      ? [
          {
            name: "edit",
            label: "Edit Message",
            systemImage: "pencil" as const,
            run: () => {
              const started = discard();
              returnToDraft(records, started ? undefined : chat, row.text);
            },
          },
        ]
      : []),
    ...copy,
    {
      name: "remove",
      label: "Remove",
      systemImage: "trash" as const,
      destructive: true as const,
      run: () => void discard(),
    },
  ];
}

/**
 * Forks the chat into a new one, whole or up to `entry`, and opens it once the server made it.
 * Says why not while the server is away.
 */
export function useFork(): (entry?: IdEntry) => void {
  const chat = useChatPresentation();

  return (entry) => {
    if (chat.away !== undefined) {
      haptic("error");
      toast.error("Couldn't fork", chat.away);

      return;
    }

    const id: IdChat = `chat_${randomUUID()}`;

    chat.connection
      .call("chats.fork", { chat: chat.chat, id, ...(entry === undefined ? {} : { entry }) })
      .then(() => router.push({ pathname: "/chat/[id]", params: { id } }))
      .catch((cause: unknown) => toast.error("Couldn't fork", describeError(cause)));
  };
}
