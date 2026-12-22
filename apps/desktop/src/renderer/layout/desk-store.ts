import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { DesksDeskList } from "@nyte-ai/sdk/server";
import { applyDeskOps, rebase } from "./desk.ts";
import type { Desk, DeskOp } from "./desk.ts";
import { readDesk, writeOp } from "./desk-wire.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { listenerSet } from "../lib/listener-set.ts";

export type DeskSnapshot =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly desk: Desk; readonly pending: number };

export interface DeskStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => DeskSnapshot;
  readonly change: (ops: readonly DeskOp[]) => boolean;
  readonly flushed: () => Promise<void>;
  readonly close: () => void;
}

export interface DeskStoreOptions {
  readonly connection: Pick<Connection, "call" | "watch">;
  readonly desk: string;
  readonly label: string;
  readonly createId: () => string;
  readonly onRefused?: (code: string) => void;
}

interface Pending {
  readonly ops: readonly DeskOp[];
  revision: number | undefined;
}

interface Held {
  readonly desk: Desk;
  readonly benchOps: readonly DeskOp[];
}

const unsupported = (cause: unknown): boolean =>
  cause instanceof ServerError && cause.code === "unsupported";

const onBench = (op: DeskOp): boolean =>
  op.kind.startsWith("bench.") || ("layout" in op && "bench" in op.layout);

function catchUp(server: Desk, { desk, benchOps }: Held): readonly DeskOp[] {
  const tabOps: readonly DeskOp[] =
    JSON.stringify(server.tabs) === JSON.stringify(desk.tabs)
      ? []
      : [
          ...server.tabs.map(({ id }) => ({ kind: "tab.close", tab: id }) as const),
          ...desk.tabs.map((tab) => ({ kind: "tab.open", new_tab: tab }) as const),
        ];
  let reached = server;

  return [...tabOps, ...benchOps].filter((op) => {
    const result = applyDeskOps(reached, [op]);

    if (result.kind === "error") return false;
    reached = result.desk;

    return true;
  });
}

export function createDeskStore(options: DeskStoreOptions): DeskStore {
  const listeners = listenerSet();
  let confirmed: Desk | undefined;
  let held: Held | undefined;
  let pending: Pending[] = [];
  let snapshot: DeskSnapshot = { status: "loading" };
  let sending: Promise<void> = Promise.resolve();
  let creating = false;
  let received = "";

  const publish = (): void => {
    if (held !== undefined) {
      snapshot = { status: "ready", desk: held.desk, pending: 0 };
    } else if (confirmed !== undefined) {
      const desk = rebase(
        confirmed,
        pending.map((entry) => entry.ops),
      );

      snapshot = { status: "ready", desk, pending: pending.length };
    }

    listeners.notify();
  };

  const settle = (): void => {
    const revision = confirmed?.revision ?? -1;

    pending = pending.filter((entry) => entry.revision === undefined || entry.revision > revision);
  };

  const refuse = (cause: unknown): void => {
    if (unsupported(cause)) return;
    options.onRefused?.(cause instanceof ServerError ? cause.code : errorMessage(cause));
  };

  const hold = (): void => {
    if (snapshot.status !== "ready") return;
    held = { desk: snapshot.desk, benchOps: pending.flatMap(({ ops }) => ops.filter(onBench)) };
    pending = [];
  };

  const send = (ops: readonly DeskOp[]): void => {
    const entry: Pending = { ops, revision: undefined };

    pending = [...pending, entry];
    publish();
    sending = sending.then(async () => {
      if (!pending.includes(entry)) return;

      try {
        const result = await options.connection.call("desks.change", {
          desk: options.desk,
          ...(confirmed === undefined ? {} : { base: confirmed.revision }),
          ops: ops.map(writeOp),
        });

        entry.revision = result.revision;
        settle();
      } catch (cause: unknown) {
        if (unsupported(cause)) hold();
        else pending = pending.filter((candidate) => candidate !== entry);
        refuse(cause);
      }

      publish();
    });
  };

  const openUnsaved = (cause: unknown): void => {
    refuse(cause);

    if (snapshot.status === "ready") return;
    const layout = {
      root: {
        kind: "pane",
        id: options.createId(),
        content: { kind: "draft", draft: options.createId() },
      },
    } as const;

    held = {
      desk: {
        id: options.desk,
        label: options.label,
        revision: 0,
        tabs: [{ id: options.createId(), preview: false, layout }],
        benches: [],
      },
      benchOps: [],
    };
    publish();
  };

  const create = (): void => {
    if (creating) return;
    creating = true;
    void options.connection
      .call("desks.create", {
        id: options.desk,
        label: options.label,
        tab: options.createId(),
        pane: options.createId(),
        draft: options.createId(),
      })
      .catch((cause: unknown) => {
        creating = false;
        openUnsaved(cause);
      });
  };

  const receive = ({ desks }: DesksDeskList): void => {
    const found = desks.find((desk) => desk.id === options.desk);

    if (found === undefined) {
      create();

      return;
    }

    const text = JSON.stringify(found);

    if (held === undefined && text === received) return;
    received = text;
    confirmed = readDesk(found);
    settle();

    if (held !== undefined) {
      const ops = catchUp(confirmed, held);

      held = undefined;

      if (ops.length > 0) {
        send(ops);

        return;
      }
    }

    publish();
  };

  const closing = new AbortController();

  void (async () => {
    try {
      const lists = options.connection.watch("desks.watch", {}, { signal: closing.signal });

      for await (const list of lists) {
        if (closing.signal.aborted) return;
        receive(list);
      }
    } catch (cause: unknown) {
      if (!closing.signal.aborted) openUnsaved(cause);
    }
  })();

  return {
    subscribe: listeners.subscribe,
    getSnapshot: () => snapshot,
    change: (ops) => {
      if (snapshot.status !== "ready") return false;
      const result = applyDeskOps(snapshot.desk, ops);

      if (result.kind === "error") return false;

      if (held === undefined) {
        send(ops);
      } else {
        held = { desk: result.desk, benchOps: [...held.benchOps, ...ops.filter(onBench)] };
        publish();
      }

      return true;
    },
    flushed: () => sending,
    close: () => closing.abort(),
  };
}
