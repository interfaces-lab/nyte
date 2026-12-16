import type { Connection } from "@nyte-ai/sdk/connect";
import { subscribeSnapshot } from "@nyte-ai/sdk/react";
import { ServerError } from "@nyte-ai/sdk/server";
import { applyDeskOps, rebase } from "../layout/desk.ts";
import type { Desk, DeskOp } from "../layout/desk.ts";
import { readDesk, writeOp } from "../layout/desk-wire.ts";
import { errorMessage } from "../../shared/error-message.ts";

/** What a window shows of its desk: the server's latest, with this window's unconfirmed edits on top. */
export type DeskSnapshot =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly desk: Desk; readonly pending: number }
  | { readonly status: "error"; readonly message: string };

export interface DeskStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => DeskSnapshot;
  /**
   * Applies a batch now and sends it, true when it applied. A batch the current desk refuses is
   * never sent; one the server refuses later is dropped from the view and reported through
   * `onRefused`.
   */
  readonly change: (ops: readonly DeskOp[]) => boolean;
  /** Resolves once the server has answered every batch changed so far, refused ones included. */
  readonly flushed: () => Promise<void>;
  readonly close: () => void;
}

export interface DeskStoreOptions {
  readonly connection: Pick<Connection, "call" | "watch">;
  readonly desk: string;
  /** The label a desk gets when this window is the first to open it. */
  readonly label: string;
  readonly createId: () => string;
  /** Hears a batch the server refused, by the server's code, or the message when there is none. */
  readonly onRefused?: (code: string) => void;
}

interface Pending {
  readonly ops: readonly DeskOp[];
  revision: number | undefined;
}

/**
 * One desk of the server, kept for a window: the desk's tabs, pane trees and benches are shared by
 * every device on the server, as Rex keeps a session on its host. Edits apply at once and go to the
 * server in the order they were made; each server snapshot replaces the confirmed desk, and the
 * edits it doesn't hold yet stay on top of it.
 */
export function createDeskStore(options: DeskStoreOptions): DeskStore {
  const listeners = new Set<() => void>();
  let confirmed: Desk | undefined;
  let failure: string | undefined;
  let pending: Pending[] = [];
  let snapshot: DeskSnapshot = { status: "loading" };
  let sending: Promise<void> = Promise.resolve();
  let creating = false;

  const publish = (): void => {
    if (confirmed === undefined) {
      snapshot =
        failure === undefined ? { status: "loading" } : { status: "error", message: failure };
    } else {
      const desk = rebase(
        confirmed,
        pending.map((entry) => entry.ops),
      );

      snapshot = { status: "ready", desk, pending: pending.length };
    }

    for (const listener of listeners) listener();
  };

  const settle = (): void => {
    const held = confirmed?.revision ?? -1;

    pending = pending.filter((entry) => entry.revision === undefined || entry.revision > held);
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
        failure = errorMessage(cause);
        publish();
      });
  };

  const stop = subscribeSnapshot(
    (signal) => options.connection.watch("desks.watch", {}, { signal }),
    (state) => {
      if (state.status === "error") {
        failure = state.message;
        publish();

        return;
      }

      if (state.status !== "ready") return;
      const found = state.data.desks.find((desk) => desk.id === options.desk);

      if (found === undefined) {
        create();

        return;
      }

      confirmed = readDesk(found);
      failure = undefined;
      settle();
      publish();
    },
  );

  const send = (entry: Pending): void => {
    sending = sending.then(async () => {
      try {
        const result = await options.connection.call("desks.change", {
          desk: options.desk,
          ...(confirmed === undefined ? {} : { base: confirmed.revision }),
          ops: entry.ops.map(writeOp),
        });

        entry.revision = result.revision;
        settle();
      } catch (cause: unknown) {
        pending = pending.filter((candidate) => candidate !== entry);
        options.onRefused?.(
          cause instanceof ServerError
            ? cause.code
            : cause instanceof Error
              ? cause.message
              : String(cause),
        );
      }

      publish();
    });
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    change: (ops) => {
      if (snapshot.status !== "ready" || applyDeskOps(snapshot.desk, ops).kind === "error") {
        return false;
      }

      const entry: Pending = { ops, revision: undefined };

      pending = [...pending, entry];
      publish();
      send(entry);

      return true;
    },
    flushed: () => sending,
    close: stop,
  };
}
