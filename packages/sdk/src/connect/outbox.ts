import { ServerError } from "../server/client.ts";
import type { IdChat, IdEntry, Method, Params, Result } from "../server/client.ts";
import { cell } from "./live.ts";
import type { Live } from "./live.ts";

export type Delivery = NonNullable<Params<"chats.send">["delivery"]>;

export type CreateParams = Omit<Params<"chats.create">, "id">;

export type Saved =
  | {
      readonly kind: "send";
      readonly id: IdEntry;
      readonly chat: IdChat;
      readonly text: string;
      readonly delivery?: Delivery;
      readonly create?: CreateParams;
    }
  | {
      readonly kind: "edit";
      readonly id: IdEntry;
      readonly chat: IdChat;
      readonly entry: IdEntry;
      readonly text: string;
    };

export interface OutboxStore {
  load(): readonly Saved[];
  save(saved: Saved): void;
  remove(id: IdEntry): void;
}

export type Unsent =
  | {
      readonly id: IdEntry;
      readonly chat: IdChat;
      readonly text: string;
      readonly state: "sending";
    }
  | {
      readonly id: IdEntry;
      readonly chat: IdChat;
      readonly text: string;
      readonly state: "refused";
      readonly error: ServerError;
    };

export interface Outbox extends Live<readonly Unsent[]> {
  send(input: {
    readonly chat: IdChat;
    readonly text: string;
    readonly delivery?: Delivery;
    readonly create?: CreateParams;
  }): IdEntry;
  edit(input: { readonly chat: IdChat; readonly entry: IdEntry; readonly text: string }): IdEntry;
  discard(id: IdEntry): void;
}

type Call = <M extends Method>(method: M, params: Params<M>) => Promise<Result<M>>;

const landing = new WeakMap<Outbox, (ids: ReadonlySet<string>) => void>();

export function markLanded(outbox: Outbox, ids: ReadonlySet<string>): void {
  landing.get(outbox)?.(ids);
}

export function memoryOutbox(): OutboxStore {
  const kept = new Map<IdEntry, Saved>();

  return {
    load: () => [...kept.values()],
    save: (saved) => kept.set(saved.id, saved),
    remove: (id) => kept.delete(id),
  };
}

interface Held {
  readonly saved: Saved;
  readonly unsent: Unsent;
  readonly answered: boolean;
}

function newEntry(): IdEntry {
  return `entry_${crypto.randomUUID()}`;
}

export function createOutbox(call: Call, store: OutboxStore = memoryOutbox()): Outbox {
  let held: readonly Held[] = store.load().map((saved) => ({
    saved,
    unsent: { id: saved.id, chat: saved.chat, text: saved.text, state: "sending" },
    answered: false,
  }));
  const list = cell<readonly Unsent[]>(held.map((one) => one.unsent));
  let sending = false;

  const publish = (next: readonly Held[]): void => {
    held = next;
    list.set(next.map((one) => one.unsent));
  };

  const settle = (id: IdEntry, change: (one: Held) => Held): void =>
    publish(held.map((one) => (one.saved.id === id ? change(one) : one)));

  const deliver = async (saved: Saved): Promise<void> => {
    if (saved.kind === "edit") {
      await call("chats.edit", {
        chat: saved.chat,
        id: saved.id,
        entry: saved.entry,
        text: saved.text,
      });

      return;
    }

    if (saved.create !== undefined) await call("chats.create", { id: saved.chat, ...saved.create });

    await call("chats.send", {
      chat: saved.chat,
      id: saved.id,
      text: saved.text,
      ...(saved.delivery === undefined ? {} : { delivery: saved.delivery }),
    });
  };

  const pump = async (): Promise<void> => {
    if (sending) return;
    sending = true;

    try {
      for (;;) {
        const next = held.find((one) => one.unsent.state === "sending" && !one.answered);

        if (next === undefined) return;
        const { saved } = next;

        try {
          await deliver(saved);
          store.remove(saved.id);
          settle(saved.id, (one) => ({ ...one, answered: true }));
        } catch (cause) {
          if (cause instanceof ServerError && cause.code === "unavailable") return;
          const error =
            cause instanceof ServerError ? cause : new ServerError("internal", String(cause));

          settle(saved.id, (one) => ({
            ...one,
            unsent: { ...one.unsent, state: "refused", error },
          }));
        }
      }
    } finally {
      sending = false;
    }
  };

  const add = (saved: Saved): IdEntry => {
    store.save(saved);
    publish([
      ...held,
      {
        saved,
        unsent: { id: saved.id, chat: saved.chat, text: saved.text, state: "sending" },
        answered: false,
      },
    ]);
    void pump();

    return saved.id;
  };

  const outbox: Outbox = {
    get: list.get,
    subscribe: list.subscribe,
    send(input) {
      return add({ kind: "send", id: newEntry(), ...input });
    },
    edit(input) {
      return add({ kind: "edit", id: newEntry(), ...input });
    },
    discard(id) {
      store.remove(id);
      publish(held.filter((one) => one.saved.id !== id));
    },
  };

  landing.set(outbox, (ids) => {
    const left = held.filter((one) => !ids.has(one.saved.id));

    if (left.length === held.length) return;

    for (const one of held) if (ids.has(one.saved.id)) store.remove(one.saved.id);
    publish(left);
  });

  void pump();

  return outbox;
}
