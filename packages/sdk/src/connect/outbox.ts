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

/** The queued or steering delivery requested by the sender. */
export type Delivery = NonNullable<Params<"chats.send">["delivery"]>;

/** The settings to apply when a message starts a chat. */
export type CreateParams = Omit<Params<"chats.create">, "id">;

/** A local copy and the same upload ID across retries. */
export interface LocalFile {
  readonly kind: "local";
  readonly id: string;
  readonly name: string;
  readonly uri: string;
}

/** An attachment already on the server. */
export interface UploadedFile {
  readonly kind: "uploaded";
  readonly file: StoreFile;
}

/** An attachment at its current stage of delivery. */
export type OutboxFile = LocalFile | UploadedFile;

/** The caller supplies a local copy or a finished upload. */
export type NewFile = Omit<LocalFile, "id"> | UploadedFile;

interface Base {
  readonly id: IdEntry;
  readonly chat: IdChat;
  readonly text: string;
  readonly files?: readonly OutboxFile[];
}

/** A persisted request to send or edit a message. */
export type Saved =
  | (Base & { readonly kind: "send"; readonly delivery?: Delivery; readonly create?: CreateParams })
  | (Base & { readonly kind: "edit"; readonly entry: IdEntry });

/** Persists each request until it lands or the owner discards it. */
export interface OutboxStore {
  load(): readonly Saved[];
  save(saved: Saved): void;
  remove(id: IdEntry): void;
}

/** Transfers a local file, then releases it once the server reference is saved. */
export interface Upload {
  (request: {
    readonly chat: IdChat;
    readonly file: LocalFile;
    readonly signal: AbortSignal;
  }): Promise<StoreFile>;
  stored?(file: LocalFile): void;
}

/** A message shown locally until the chat acknowledges it. */
export type Unsent = Base & { readonly create?: CreateParams } & (
    | { readonly state: "sending" | "sent" }
    | { readonly state: "refused"; readonly error: ServerError }
  );

/** Queues messages and exposes their current delivery state. */
export interface Outbox extends Live<readonly Unsent[]> {
  send(
    input: Omit<Extract<Saved, { readonly kind: "send" }>, "kind" | "id" | "files"> & {
      readonly files?: readonly NewFile[];
    },
  ): IdEntry;
  edit(
    input: Omit<Extract<Saved, { readonly kind: "edit" }>, "kind" | "id" | "files"> & {
      readonly files?: readonly NewFile[];
    },
  ): IdEntry;
  /** Requeues a refused request with its original ID and completed uploads. */
  retry(id: IdEntry): void;
  discard(id: IdEntry): void;
}

/** Connects the outbox to the server, storage and file transfers. */
export interface OutboxOptions {
  readonly call: Server["call"];
  readonly ready: () => Promise<unknown>;
  readonly signal: AbortSignal;
  readonly store?: OutboxStore;
  readonly upload?: Upload;
}

const FIRST_UPLOAD_RETRY_MS = 250;
const LONGEST_UPLOAD_RETRY_MS = 5000;

/** Retains queued requests for the lifetime of this store. */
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

/** Persists requests and each completed upload before continuing delivery. */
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

  const uploadOne = async (
    chat: IdChat,
    local: LocalFile,
    signal: AbortSignal,
  ): Promise<StoreFile> => {
    if (upload === undefined) {
      throw new ServerError("bad_request", "This connection was opened without an upload.");
    }
    for (let wait = FIRST_UPLOAD_RETRY_MS; ; wait = Math.min(wait * 2, LONGEST_UPLOAD_RETRY_MS)) {
      await ready();
      try {
        return await upload({ chat, file: local, signal });
      } catch (cause) {
        if (cause instanceof ServerError && cause.code !== "unavailable") throw cause;
        if (signal.aborted) throw new ServerError("unavailable", "The upload was given up.");
        await waitMs(wait, signal);
      }
    }
  };

  const uploadFiles = async (
    next: { saved: Saved; unsent: Unsent },
    signal: AbortSignal,
  ): Promise<void> => {
    for (;;) {
      const local = next.saved.files?.find((file) => file.kind === "local");
      if (local === undefined || !queue.has(next.saved.id)) return;
      const file = await uploadOne(next.saved.chat, local, signal);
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
      upload?.stored?.(local);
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
          await uploadFiles(next, AbortSignal.any([signal, stop.signal]));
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
    retry(id) {
      const next = queue.get(id);
      if (next?.unsent.state !== "refused") return;
      next.unsent = unsent(next.saved);
      sync();
      void pump();
    },
    discard(id) {
      store.remove(id);
      queue.delete(id);
      if (pumping?.id === id) pumping.stop.abort();
      sync();
    },
  };
}
