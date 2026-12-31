import { router } from "expo-router";
import { randomUUID } from "expo-crypto";
import { setStringAsync } from "expo-clipboard";
import type { SFSymbol } from "expo-symbols";
import type { Connection, Outbox } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat, IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import {
  EDIT_ENDED_NOTICES,
  releaseWithdrawn,
  steerQueued,
  stopRun,
  wholeQueued,
  wholeSent,
} from "@nyte-ai/sdk/view";
import { moveRefusedToDraft, takeBack } from "../composer/draft-records.ts";
import { openTextEdit } from "../composer/drafts.ts";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { discardAttachment } from "../media/files-picker.ts";
import { localCopies } from "../media/staged-message.ts";
import type { KeyValue } from "../store/saved.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { useChatPresentation, useChatStructure } from "./active-chat.tsx";
import { cachedAttachment } from "./reply-images.ts";
import type { TranscriptRow } from "./transcript-items.ts";

type UserRow = Extract<TranscriptRow, { kind: "user" }>;

const STALE_INBOX = "This chat is still updating.";

/** An action shared by a message's menu and accessibility controls. */
export interface MessageChoice {
  readonly name: string;
  readonly label: string;
  readonly systemImage: SFSymbol;
  readonly destructive?: true;
  readonly run: () => void;
}

/** Returns the actions available at the message's current delivery stage. */
export function useMessageChoices(row: UserRow): readonly MessageChoice[] {
  const chat = useChatPresentation();
  const { host, store } = useHost();
  const { connection } = chat;
  const { activeRun } = useChatStructure();

  const refusal = chat.away ?? (chat.fresh ? undefined : STALE_INBOX);
  const attempt = (failure: string, call: () => Promise<unknown>) => () => {
    call().catch((cause: unknown) => toast.error(failure, describeError(cause)));
  };
  const onServer = (failure: string, call: () => Promise<unknown>) =>
    refusal === undefined
      ? attempt(failure, call)
      : () => {
          haptic("error");
          toast.error(failure, refusal);
        };
  const item: StoreItem = {
    id: row.entry,
    delivery: "queue",
    text: row.text,
    clipped: row.clipped,
    files: [...row.files],
  };
  const readWhole = async (): Promise<StoreItem> => {
    if (row.waiting !== "inbox") {
      return { ...item, text: await wholeSent(connection, chat.chat, item) };
    }
    const whole = await wholeQueued(connection, chat.chat, item);
    if (whole === undefined) throw new Error(EDIT_ENDED_NOTICES.missing);

    return whole;
  };

  const copy: readonly MessageChoice[] =
    row.text === ""
      ? []
      : [
          {
            name: "copy",
            label: "Copy Message",
            systemImage: "doc.on.doc",
            run: attempt("Couldn't copy", async () => setStringAsync((await readWhole()).text)),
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
                run: attempt("Couldn't edit", async () => {
                  const { text } = await readWhole();
                  openTextEdit(store.records, chat.chat, {
                    kind: "sent",
                    entry: row.entry,
                    text,
                    files: row.files,
                  });
                }),
              },
            ]
          : []),
      ];
    case "inbox":
      return inboxChoices(
        row,
        item,
        readWhole,
        chat.chat,
        activeRun,
        connection,
        store.records,
        onServer,
        copy,
      );
    case "outbox":
      return outboxChoices(row, host.id, connection.outbox, store.records, copy);
    default: {
      const exhaustive: never = row.waiting;

      return exhaustive;
    }
  }
}

function inboxChoices(
  row: UserRow,
  item: StoreItem,
  readWhole: () => Promise<StoreItem>,
  chat: IdChat,
  run: ChatsRunView | undefined,
  connection: Connection,
  records: KeyValue,
  onServer: (failure: string, call: () => Promise<unknown>) => () => void,
  copy: readonly MessageChoice[],
): readonly MessageChoice[] {
  const waits = row.delivery.kind === "queued" || row.delivery.kind === "held";
  const sendNow =
    row.delivery.kind === "held" || row.delivery.kind === "queued"
      ? onServer("Couldn't send", () =>
          steerQueued(connection, chat, item, row.delivery.kind === "held"),
        )
      : row.delivery.kind === "joining" && run !== undefined
        ? onServer("Couldn't send", async () => {
            const withdrawn = await stopRun(connection, chat, run);

            takeBack(connection, records, chat, withdrawn);
            releaseWithdrawn(connection, chat, withdrawn);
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
            run: onServer("Couldn't edit", async () =>
              openTextEdit(records, chat, { kind: "queued", item: await readWhole() }),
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
  host: string,
  outbox: Outbox,
  records: KeyValue,
  copy: readonly MessageChoice[],
): readonly MessageChoice[] {
  const remove = () => {
    const unsent = outbox.get().find((message) => message.id === row.entry);
    if (unsent === undefined || unsent.state === "sent") return;
    outbox.discard(row.entry);
    for (const uri of localCopies(unsent.files)) discardAttachment(uri);
    if (unsent.create !== undefined) router.back();
  };

  const edit = () => {
    const target = moveRefusedToDraft(records, outbox, row.entry, (chat, file) =>
      cachedAttachment(host, chat, file),
    );
    if (target === "new") router.back();
  };

  return [
    ...(row.delivery.kind === "refused"
      ? [
          {
            name: "edit",
            label: "Edit Message",
            systemImage: "pencil" as const,
            run: edit,
          },
          {
            name: "retry",
            label: "Retry",
            systemImage: "arrow.clockwise" as const,
            run: () => outbox.retry(row.entry),
          },
        ]
      : []),
    ...copy,
    {
      name: "remove",
      label: "Remove",
      systemImage: "trash" as const,
      destructive: true as const,
      run: remove,
    },
  ];
}

/** Forks from a selected entry or from the latest turn. */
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
