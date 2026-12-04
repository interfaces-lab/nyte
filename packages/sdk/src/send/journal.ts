import { asId, SdkError } from "@nyte-ai/schema";
import type {
  Disposer,
  HeadName,
  HostId,
  JournalEntry,
  Message,
  OperationOutput,
  QueuedMessage,
  ReceiptId,
  SessionId,
  SessionView,
  UserContent,
} from "@nyte-ai/schema";
import { dev } from "@nyte-ai/core/client";
import type { Rows } from "../connection/rows.ts";
import { untilOpen } from "../live/link.ts";
import { listenerSet, retryDelay } from "../live/store.ts";
import type { Live } from "../live/store.ts";
import { linkLost } from "../wire/errors.ts";
import { storedJournal } from "./stored.ts";
import type { JournalStorage, StartEntry, StartInput } from "./stored.ts";

export interface JournalLoop {
  send(entry: Omit<JournalEntry, "host">): Promise<Sent>;
  /** Stores the start before it returns, then posts it until the host answers or the connection closes. */
  start(input: StartInput): Promise<Started>;
  unsent(session: SessionId, head: HeadName): readonly QueuedMessage[];
  landed(session: SessionId, head: HeadName, view: Landed, seq: number): void;
  expired(session: SessionId, head: HeadName): readonly Message["id"][];
  resend(session: SessionId, message: Message["id"]): Promise<boolean>;
  discard(session: SessionId, message: Message["id"]): Promise<boolean>;
  held(id: ReceiptId): Promise<Sending>;
  subscribe(listener: () => void): Disposer;
  readonly refused: RefusedSends;
}

/** A send or chat start the journal replayed, at connect or on `resend`, that the host refused: nothing sends it again, and no `send` is left to hear of it. A start lists its session's id as `id`, on the `main` head. */
export interface RefusedSend {
  readonly id: ReceiptId;
  readonly session: SessionId;
  readonly head: HeadName;
  readonly content: UserContent;
  readonly error: unknown;
}

/**
 * The replayed sends the host refused, oldest first, the same array until it changes. Each stays
 * listed until `take` takes it, so a client that looks after the host answered still gets its text
 * back.
 */
export interface RefusedSends extends Live<readonly RefusedSend[]> {
  take(id: ReceiptId): void;
}

type Unanswered = "kept" | "removed" | "dropped";

export interface Sending {
  unanswered(): Unanswered | null;
}

const EXPIRES_MS = 24 * 60 * 60 * 1000;

const EXPIRED_REASON = "it waited more than a day";

const EXPIRED = Symbol("expired");

type Sent = OperationOutput<"head.send">;

type Started = OperationOutput<"sessions.start">;

const MAIN = asId<"head">("main");

type Landed = Pick<SessionView, "messages" | "queue" | "leadingPrompt">;

interface Held {
  entry: JournalEntry;
  attempts: number;
  retrying: { readonly at: number; readonly reason: string } | null;
  answered: Message["id"] | null;
  answeredAfter: number | null;
  expired: boolean;
  discarded: AbortController;
  unanswered: Unanswered | null;
}

export function journalLoop(rows: Rows, host: HostId, storage: JournalStorage): JournalLoop {
  const stored = storedJournal(storage);
  const held = new Map<string, Held>();
  const waiting = new Map<string, PromiseWithResolvers<Sending>>();
  const writes = new Map<string, Promise<void>>();
  const tails = new Map<string, Promise<void>>();
  const shown = new Map<string, number>();
  const listeners = listenerSet();
  const refusals = listenerSet();
  let refused: readonly RefusedSend[] = [];
  const changed = listeners.notify;

  const closing = (): boolean =>
    rows.link.closed.aborted || rows.link.snapshot().kind === "refused";

  const queued = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const done = (tails.get(key) ?? Promise.resolve()).then(work);

    const tail = done.then(
      () => undefined,
      () => undefined,
    );

    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });

    return done;
  };

  const attempt = async (entry: JournalEntry): Promise<Sent | typeof EXPIRED> => {
    const { id, session, head, content, options } = entry;

    if (Date.now() - entry.at >= EXPIRES_MS) {
      const seen = await rows.call("receipt.status", { session, receipt: id });

      if (seen.kind === "missing") return EXPIRED;
    }

    return rows.call("head.send", { session, head, content, options: { ...options, id } });
  };

  const post = async (current: Held): Promise<Sent> => {
    const { id, session } = current.entry;
    const discarded = current.discarded.signal;

    for (;;) {
      discarded.throwIfAborted();

      try {
        const sent = await attempt(current.entry);

        if (sent === EXPIRED) break;

        if (!discarded.aborted) return sent;
        await rows.call("receipt.stop", { session, receipt: id });
      } catch (error) {
        const kept = closing();

        if (kept || !linkLost(error)) {
          if (!kept) stored.remove(host, id);
          current.unanswered ??= kept ? "kept" : "dropped";
          held.delete(id);
          changed();

          throw error;
        }

        current.attempts += 1;
        const delay = retryDelay(current.attempts - 1);
        dev("sdk", "send retrying", { receipt: id, attempts: current.attempts, delay });
        current.retrying = { at: Date.now() + delay, reason: error.message };
        changed();
        await untilOpen(rows.link, delay, AbortSignal.any([rows.link.closed, discarded]));
      }
    }

    current.expired = true;
    current.unanswered = "kept";
    current.retrying = { at: current.entry.at + EXPIRES_MS, reason: EXPIRED_REASON };
    dev("sdk", "send expired", { receipt: id, attempts: current.attempts });
    changed();

    throw new SdkError(
      "timeout",
      "The message wasn't sent: it waited more than a day. Send it again or remove it.",
    );
  };

  const retarget = async (current: Held, message: Message["id"]): Promise<void> => {
    const target = current.entry.options.replace ?? current.entry.id;

    if (message === target) return;
    const all = [...held.values()];

    const later = all
      .slice(all.indexOf(current) + 1)
      .filter(
        ({ entry }) =>
          entry.session === current.entry.session &&
          entry.head === current.entry.head &&
          entry.options.replace === target,
      );

    for (const row of later) {
      row.entry = { ...row.entry, options: { ...row.entry.options, replace: message } };
      stored.put({ kind: "send", entry: row.entry });
    }
  };

  const hold = (entry: JournalEntry): Promise<Sent> => {
    const current: Held = {
      entry,
      attempts: 0,
      retrying: null,
      answered: null,
      answeredAfter: null,
      expired: false,
      discarded: new AbortController(),
      unanswered: null,
    };

    const key = JSON.stringify([entry.session, entry.head]);

    const sent = queued(key, async () => {
      const answer = await post(current);
      current.answered = answer.message;
      current.answeredAfter = shown.get(key) ?? null;
      await retarget(current, answer.message);
      dev("sdk", "send answered", { receipt: entry.id, attempts: current.attempts + 1 });
      changed();

      return answer;
    });

    held.set(entry.id, current);
    waiting.get(entry.id)?.resolve({ unanswered: () => current.unanswered });
    waiting.delete(entry.id);
    changed();

    return sent;
  };

  const refuse = (send: RefusedSend): void => {
    refused = refused.concat(send);
    refusals.notify();
  };

  const replayFailed = (id: string, error: unknown): void => {
    dev("sdk", "replay failed", {
      receipt: id,
      code: error instanceof SdkError ? error.code : "internal",
    });
  };

  const holdReplayed = (entry: JournalEntry): void => {
    const sent = hold(entry);
    const current = held.get(entry.id);

    sent.catch((error: unknown) => {
      replayFailed(entry.id, error);

      if (current?.unanswered !== "dropped") return;
      const { id, session, head, content } = entry;
      refuse({ id, session, head, content, error });
    });
  };

  const replay = (entries: readonly JournalEntry[]): void => {
    for (const entry of entries.filter((entry) => entry.host === host)) holdReplayed(entry);
  };

  const begin = (entry: StartEntry): Promise<Started> => {
    const { id } = entry.input;

    return queued(JSON.stringify([id, MAIN]), () => rows.wait("sessions.start", entry.input)).then(
      (started) => {
        stored.remove(host, id);

        return started;
      },
      (error: unknown) => {
        if (!closing()) stored.remove(host, id);

        throw error;
      },
    );
  };

  const beginReplayed = (entry: StartEntry): void => {
    begin(entry).catch((error: unknown) => {
      replayFailed(entry.input.id, error);

      if (closing()) return;
      const { id: session, content } = entry.input;
      refuse({ id: asId<"receipt">(session), session, head: MAIN, content, error });
    });
  };

  const shownHeld = (session: SessionId, head: HeadName): ReadonlyMap<Message["id"], Held> => {
    const shown = new Map<Message["id"], Held>();
    const slots = new Map<Message["id"], Message["id"]>();

    for (const current of held.values()) {
      if (current.entry.session !== session || current.entry.head !== head) continue;
      const target = current.entry.options.replace ?? asId<"message">(current.entry.id);
      const slot = slots.get(target) ?? target;
      shown.set(slot, current);

      if (current.answered !== null && current.answered !== target) {
        slots.set(current.answered, slot);
      }
    }

    return shown;
  };

  const expiredHeld = (session: SessionId, message: Message["id"]): readonly Held[] =>
    [...held.values()].filter(
      (current) =>
        current.expired &&
        current.entry.session === session &&
        (current.entry.options.replace ?? asId<"message">(current.entry.id)) === message,
    );

  for (const journaled of stored.load(host)) {
    if (journaled.kind === "send") holdReplayed(journaled.entry);
    else beginReplayed(journaled.entry);
  }

  return {
    async send(unhosted) {
      const entry = { ...unhosted, host };
      const key = JSON.stringify([entry.session, entry.head]);

      const written = (writes.get(key) ?? Promise.resolve()).then(() => {
        stored.put({ kind: "send", entry });

        return { sent: hold(entry) };
      });

      const tail = written.then(
        () => undefined,
        () => {
          waiting.delete(entry.id);
        },
      );

      writes.set(key, tail);
      void tail.then(() => {
        if (writes.get(key) === tail) writes.delete(key);
      });

      return (await written).sent;
    },
    start(input) {
      const entry = { host, at: Date.now(), input };
      stored.put({ kind: "start", entry });

      return begin(entry);
    },
    unsent: (session, head) =>
      [...shownHeld(session, head)].map(([id, current]) => unsentMessage(id, current)),
    expired: (session, head) =>
      [...shownHeld(session, head)].flatMap(([id, current]) => (current.expired ? [id] : [])),
    landed(session, head, view, seq) {
      const key = JSON.stringify([session, head]);
      shown.set(key, Math.max(shown.get(key) ?? 0, seq));

      if (held.size === 0) return;
      const ids = new Set([...view.messages, ...view.queue].map((message) => message.id));

      if (view.leadingPrompt !== null) ids.add(view.leadingPrompt.id);

      for (const [receipt, current] of held) {
        const { answered, answeredAfter, entry } = current;

        if (
          answered === null ||
          entry.session !== session ||
          entry.head !== head ||
          (!ids.has(answered) && answeredAfter !== null && seq <= answeredAfter)
        ) {
          continue;
        }
        held.delete(receipt);
        stored.remove(host, receipt);
        dev("sdk", "send landed", { receipt });
      }
    },
    async resend(session, message) {
      const again = expiredHeld(session, message).map((current) => ({
        ...current.entry,
        at: Date.now(),
      }));

      for (const entry of again) {
        held.delete(entry.id);
        stored.put({ kind: "send", entry });
      }
      dev("sdk", "send again", { receipts: again.map((entry) => entry.id) });
      replay(again);

      return again.length > 0;
    },
    async discard(session, message) {
      const gone = [...held.values()].filter(
        (current) =>
          current.answered === null &&
          current.entry.session === session &&
          (current.entry.options.replace ?? asId<"message">(current.entry.id)) === message,
      );

      for (const current of gone) {
        held.delete(current.entry.id);
        stored.remove(host, current.entry.id);
        current.unanswered = "removed";
        current.discarded.abort(
          new SdkError("unknown", "The message was removed before the host had it."),
        );
      }

      if (gone.length > 0) changed();

      return gone.length > 0;
    },
    held(id) {
      const current = held.get(id);

      if (current !== undefined) return Promise.resolve({ unanswered: () => current.unanswered });
      const known = waiting.get(id) ?? Promise.withResolvers<Sending>();
      waiting.set(id, known);

      return known.promise;
    },
    subscribe: listeners.subscribe,
    refused: {
      subscribe: refusals.subscribe,
      snapshot: () => refused,
      take(id) {
        if (!refused.some((send) => send.id === id)) return;
        refused = refused.filter((send) => send.id !== id);
        refusals.notify();
      },
    },
  };
}

function unsentMessage(id: Message["id"], { entry, attempts, retrying }: Held): QueuedMessage {
  return {
    id,
    turn: asId<"turn">(`pending:${id}`),
    at: entry.at,
    kind: "user",
    content: entry.content,
    source: entry.options.source ?? { kind: "user" },
    delivery: entry.options.delivery ?? "steer",
    status: { kind: "unsent", attempts, retrying },
    siblings: { index: 0, count: 1, ids: [] },
  };
}
