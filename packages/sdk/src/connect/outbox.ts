import { ServerError } from "../server/client.ts";
import type {
  ChatsAttachment,
  IdChat,
  IdEntry,
  Params,
  Server,
  StoreFile,
} from "../server/client.ts";
import { cell } from "./live.ts";
import type { Live } from "./live.ts";

/** How a message joins a chat that is running: steer the run, or wait in the queue. */
export type Delivery = NonNullable<Params<"chats.send">["delivery"]>;
/** The chat a queued message creates before it is sent, without the id the message names. */
export type CreateParams = Omit<Params<"chats.create">, "id">;

/**
 * A file a queued message carries that is still only on this device. The outbox hands it to
 * {@linkcode OutboxOptions.upload} before the message goes.
 */
export interface LocalFile {
  readonly kind: "local";
  /** The upload's id, a lowercase UUID kept so a retried upload lands on the same server file. */
  readonly id: string;
  /** The file's name, without a folder. */
  readonly name: string;
  /** Where the app reads the bytes from, such as a `file://` URI. The SDK only passes it on. */
  readonly uri: string;
}

/** A file a queued message carries that is already on the server's host. */
export interface UploadedFile {
  readonly kind: "uploaded";
  /** The file as the server answered its upload. */
  readonly file: StoreFile;
}

/**
 * A file in a queued message: {@linkcode LocalFile} until its upload lands, then
 * {@linkcode UploadedFile}.
 *
 * @see {@linkcode Outbox.send}
 */
export type OutboxFile = LocalFile | UploadedFile;

/** A file given to {@linkcode Outbox.send} or {@linkcode Outbox.edit}; the outbox picks a local file's upload id. */
export type NewFile = Omit<LocalFile, "id"> | UploadedFile;

interface Base {
  readonly id: IdEntry;
  readonly chat: IdChat;
  readonly text: string;
  /** The message's files, in order. Absent when it carries none. */
  readonly files?: readonly OutboxFile[];
}

/**
 * A queued message as an {@linkcode OutboxStore} keeps it: a send, or an edit of an earlier entry.
 * Each upload that lands is saved again, so a restart doesn't upload the file twice.
 */
export type Saved =
  | (Base & { readonly kind: "send"; readonly delivery?: Delivery; readonly create?: CreateParams })
  | (Base & { readonly kind: "edit"; readonly entry: IdEntry });

/**
 * Where the outbox keeps queued messages so they survive a restart. Calls are synchronous; the
 * outbox calls them as it queues, uploads, sends and discards.
 */
export interface OutboxStore {
  /** Every saved message, oldest first. */
  load(): readonly Saved[];
  /** Saves a message, replacing a saved one with the same id. */
  save(saved: Saved): void;
  /** Forgets a message. */
  remove(id: IdEntry): void;
}

/**
 * Puts one {@linkcode LocalFile} on the server's host under `chat` and answers the server's file,
 * as `uploadedFile` reads it. Reject with a {@linkcode ServerError} the server answered
 * to refuse the message; any other rejection means the server wasn't reached, and the outbox tries
 * the upload again later. `signal` aborts when the connection closes.
 */
export type Upload = (request: {
  readonly chat: IdChat;
  readonly file: LocalFile;
  readonly signal: AbortSignal;
}) => Promise<StoreFile>;

/**
 * A queued message as the app shows it: `sending` while its files upload and it goes, `sent` once
 * the server took it, `refused` with the server's reason. `create` is the chat a send starts, so
 * the app can show that chat before the server has it.
 */
export type Unsent = Base & { readonly create?: CreateParams } & (
    | { readonly state: "sending" | "sent" }
    | { readonly state: "refused"; readonly error: ServerError }
  );

/**
 * The connection's queue of messages to send, in order, across drops and restarts. Read it as a
 * {@linkcode Live} list of {@linkcode Unsent}.
 *
 * @see {@linkcode Connection.outbox}
 */
export interface Outbox extends Live<readonly Unsent[]> {
  /**
   * Queues a message and answers its entry id.
   *
   * @throws {Error} when `files` holds a local file and the connection was opened without `upload`.
   */
  send(
    input: Omit<Extract<Saved, { readonly kind: "send" }>, "kind" | "id" | "files"> & {
      readonly files?: readonly NewFile[];
    },
  ): IdEntry;
  /**
   * Queues an edit of an earlier entry and answers the new entry's id.
   *
   * @throws {Error} when `files` holds a local file and the connection was opened without `upload`.
   */
  edit(
    input: Omit<Extract<Saved, { readonly kind: "edit" }>, "kind" | "id" | "files"> & {
      readonly files?: readonly NewFile[];
    },
  ): IdEntry;
  /**
   * Forgets a message. A sent or refused one leaves the list, and a queued one is not sent. For a
   * message being sent, the request in flight is cancelled, though the server may already have it.
   */
  discard(id: IdEntry): void;
}

/**
 * How {@linkcode createOutbox} reaches the server. `ready` resolves once the connection is open and
 * rejects with an `unavailable` {@linkcode ServerError} once it is closed for good.
 */
export interface OutboxOptions {
  readonly call: Server["call"];
  readonly ready: () => Promise<unknown>;
  readonly signal: AbortSignal;
  readonly store?: OutboxStore;
  readonly upload?: Upload;
}

const FIRST_UPLOAD_RETRY_MS = 250;
const LONGEST_UPLOAD_RETRY_MS = 5000;

/** An {@linkcode OutboxStore} that keeps messages until the process ends. */
export function memoryOutbox(): OutboxStore {
  const kept = new Map<IdEntry, Saved>();
  return {
    load: () => [...kept.values()],
    save: (saved) => kept.set(saved.id, saved),
    remove: (id) => kept.delete(id),
  };
}

function attachments(saved: Saved): { readonly files?: ChatsAttachment[] } {
  if (saved.files === undefined) return {};

  return {
    files: saved.files.flatMap((file) =>
      file.kind === "uploaded" ? [{ path: file.file.path }] : [],
    ),
  };
}

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Makes a connection's outbox and starts sending what the store kept. */
export function createOutbox(options: OutboxOptions): Outbox {
  const { call, ready, signal, store = memoryOutbox(), upload } = options;
  const unsent = (saved: Saved): Unsent => ({
    id: saved.id,
    chat: saved.chat,
    text: saved.text,
    ...(saved.files === undefined ? {} : { files: saved.files }),
    ...(saved.kind === "send" && saved.create !== undefined ? { create: saved.create } : {}),
    state: "sending",
  });
  const item = (saved: Saved): { saved: Saved; unsent: Unsent } => ({
    saved,
    unsent: unsent(saved),
  });
  const queue = new Map(store.load().map((saved) => [saved.id, item(saved)]));
  const list = cell<readonly Unsent[]>([]);
  const sync = (): void => list.set([...queue.values()].map((e) => e.unsent));
  let sending = false;
  let pumping: { readonly id: IdEntry; readonly stop: AbortController } | undefined;

  const uploadOne = async (chat: IdChat, local: LocalFile): Promise<StoreFile> => {
    if (upload === undefined) {
      throw new ServerError("bad_request", "This connection was opened without an upload.");
    }
    for (let wait = FIRST_UPLOAD_RETRY_MS; ; wait = Math.min(wait * 2, LONGEST_UPLOAD_RETRY_MS)) {
      await ready();
      try {
        return await upload({ chat, file: local, signal });
      } catch (cause) {
        if (cause instanceof ServerError && cause.code !== "unavailable") throw cause;
        if (signal.aborted) throw new ServerError("unavailable", "The connection was closed.");
        await waitMs(wait, signal);
      }
    }
  };

  const uploadFiles = async (next: { saved: Saved; unsent: Unsent }): Promise<void> => {
    for (;;) {
      const local = next.saved.files?.find((file) => file.kind === "local");
      if (local === undefined || !queue.has(next.saved.id)) return;
      const file = await uploadOne(next.saved.chat, local);
      if (!queue.has(next.saved.id)) return;
      const saved: Saved = {
        ...next.saved,
        files: next.saved.files?.map((held) =>
          held === local ? { kind: "uploaded", file } : held,
        ),
      };
      store.save(saved);
      next.saved = saved;
      next.unsent = unsent(saved);
      sync();
    }
  };

  const pump = async (): Promise<void> => {
    if (sending) return;
    sending = true;
    try {
      for (;;) {
        const next = [...queue.values()].find((e) => e.unsent.state === "sending");
        if (!next) return;
        const base = { id: next.saved.id, chat: next.saved.chat, text: next.saved.text };
        const stop = new AbortController();
        const opts = { signal: stop.signal };
        pumping = { id: base.id, stop };
        try {
          await uploadFiles(next);
          const { saved } = next;
          if (!queue.has(saved.id)) continue;
          if (saved.kind === "edit") {
            await call("chats.edit", { ...base, entry: saved.entry, ...attachments(saved) }, opts);
          } else {
            if (saved.create) {
              await call("chats.create", { id: base.chat, ...saved.create }, opts);
            }
            await call(
              "chats.send",
              { ...base, ...attachments(saved), delivery: saved.delivery },
              opts,
            );
          }
          store.remove(base.id);
          next.unsent = { ...unsent(saved), state: "sent" };
        } catch (cause) {
          if (!queue.has(base.id)) continue;
          if (cause instanceof ServerError && cause.code === "unavailable") return;
          const error =
            cause instanceof ServerError ? cause : new ServerError("internal", String(cause));
          next.unsent = { ...unsent(next.saved), state: "refused", error };
        }
        sync();
      }
    } finally {
      sending = false;
    }
  };

  const files = (given: readonly NewFile[] | undefined): { readonly files?: OutboxFile[] } => {
    if (given === undefined) return {};
    if (upload === undefined && given.some((file) => file.kind === "local")) {
      throw new Error(
        "A message with a local file needs an upload: pass `upload` to open(), or upload the file first and give it as uploaded.",
      );
    }

    return {
      files: given.map((file) =>
        file.kind === "local" ? { ...file, id: crypto.randomUUID() } : file,
      ),
    };
  };

  const add = (saved: Saved): IdEntry => {
    store.save(saved);
    queue.set(saved.id, item(saved));
    sync();
    void pump();
    return saved.id;
  };

  sync();
  void pump();

  return {
    get: list.get,
    subscribe: list.subscribe,
    send: ({ files: given, ...input }) =>
      add({ kind: "send", id: `entry_${crypto.randomUUID()}`, ...input, ...files(given) }),
    edit: ({ files: given, ...input }) =>
      add({ kind: "edit", id: `entry_${crypto.randomUUID()}`, ...input, ...files(given) }),
    discard(id) {
      store.remove(id);
      queue.delete(id);
      if (pumping?.id === id) pumping.stop.abort();
      sync();
    },
  };
}
