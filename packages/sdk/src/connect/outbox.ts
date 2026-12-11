import { ServerError } from "../server/client.ts";
import type { IdChat, IdEntry, Params, Server } from "../server/client.ts";
import { cell } from "./live.ts";
import type { Live } from "./live.ts";

export type Delivery = NonNullable<Params<"chats.send">["delivery"]>;
export type CreateParams = Omit<Params<"chats.create">, "id">;

interface Base {
  readonly id: IdEntry;
  readonly chat: IdChat;
  readonly text: string;
}

export type Saved =
  | (Base & { readonly kind: "send"; readonly delivery?: Delivery; readonly create?: CreateParams })
  | (Base & { readonly kind: "edit"; readonly entry: IdEntry });

export interface OutboxStore {
  load(): readonly Saved[];
  save(saved: Saved): void;
  remove(id: IdEntry): void;
}

export type Unsent =
  | (Base & { readonly state: "sending" | "sent" })
  | (Base & { readonly state: "refused"; readonly error: ServerError });

export interface Outbox extends Live<readonly Unsent[]> {
  send(input: Omit<Extract<Saved, { readonly kind: "send" }>, "kind" | "id">): IdEntry;
  edit(input: Omit<Extract<Saved, { readonly kind: "edit" }>, "kind" | "id">): IdEntry;
  discard(id: IdEntry): void;
}

export function memoryOutbox(): OutboxStore {
  const kept = new Map<IdEntry, Saved>();
  return {
    load: () => [...kept.values()],
    save: (saved) => kept.set(saved.id, saved),
    remove: (id) => kept.delete(id),
  };
}

export function createOutbox(call: Server["call"], store: OutboxStore = memoryOutbox()): Outbox {
  const item = (saved: Saved): { readonly saved: Saved; unsent: Unsent } => ({
    saved,
    unsent: { id: saved.id, chat: saved.chat, text: saved.text, state: "sending" },
  });
  const queue = new Map(store.load().map((saved) => [saved.id, item(saved)]));
  const list = cell<readonly Unsent[]>([]);
  const sync = (): void => list.set([...queue.values()].map((e) => e.unsent));
  let sending = false;

  const pump = async (): Promise<void> => {
    if (sending) return;
    sending = true;
    try {
      for (;;) {
        const next = [...queue.values()].find((e) => e.unsent.state === "sending");
        if (!next) return;
        const { saved } = next;
        const base = { id: saved.id, chat: saved.chat, text: saved.text };
        try {
          if (saved.kind === "edit") {
            await call("chats.edit", { ...base, entry: saved.entry });
          } else {
            if (saved.create) {
              await call("chats.create", { id: base.chat, ...saved.create });
            }
            await call("chats.send", { ...base, delivery: saved.delivery });
          }
          store.remove(base.id);
          next.unsent = { ...base, state: "sent" };
        } catch (cause) {
          if (cause instanceof ServerError && cause.code === "unavailable") return;
          const error =
            cause instanceof ServerError ? cause : new ServerError("internal", String(cause));
          next.unsent = { ...base, state: "refused", error };
        }
        sync();
      }
    } finally {
      sending = false;
    }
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
    send: (input) => add({ kind: "send", id: `entry_${crypto.randomUUID()}`, ...input }),
    edit: (input) => add({ kind: "edit", id: `entry_${crypto.randomUUID()}`, ...input }),
    discard(id) {
      store.remove(id);
      queue.delete(id);
      sync();
    },
  };
}
