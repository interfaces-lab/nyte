import type { IdChat, IdEntry, Result } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { entryText } from "../model/chat.ts";
import type { Effect } from "../model/effect.ts";
import type { Msg } from "../model/msg.ts";
import type { Ports } from "./ports.ts";

export interface Runner {
  /** Starts what runs for as long as the app does: the connection's state, the outbox, the chat list and the first chat. */
  start(chat: IdChat | null): void;
  run(effect: Effect): void;
  readonly exited: Promise<number>;
  dispose(): void;
}

type Of<K extends Effect["kind"]> = Extract<Effect, { readonly kind: K }>;

function reason(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function unlessChatMovedOn(read: () => Promise<void>): Promise<void> {
  try {
    await read();
  } catch (cause) {
    if (!(cause instanceof ServerError && cause.code === "conflict")) throw cause;
  }
}

export function createRunner(ports: Ports, dispatch: (msg: Msg) => void): Runner {
  const { connection } = ports;
  const { outbox } = connection;
  const life = new AbortController();
  const exit = Promise.withResolvers<number>();
  const scopes = new Map<string, AbortController>();

  const onlyStream = (name: string): AbortSignal => {
    scopes.get(name)?.abort();
    const controller = new AbortController();
    scopes.set(name, controller);
    life.signal.addEventListener("abort", () => controller.abort(), { once: true });

    return controller.signal;
  };

  const failed = (cause: unknown): void => {
    if (!life.signal.aborted) dispatch({ kind: "notice", tone: "error", text: reason(cause) });
  };

  const followOnceSent = async (id: IdEntry, chat: IdChat): Promise<void> => {
    const sent = await new Promise<boolean>((settled) => {
      const check = (): boolean => {
        const state = outbox.get().find((one) => one.id === id)?.state;

        if (state === "sending") return false;
        settled(state === "sent");

        return true;
      };

      if (check()) return;
      const leave = outbox.subscribe(() => {
        if (check()) leave();
      });

      life.signal.addEventListener("abort", leave, { once: true });
    });

    if (sent) await follow(chat);
  };

  const follow = async (chat: IdChat): Promise<void> => {
    const signal = onlyStream("chat");

    try {
      const events = connection.watch("turns.watch", { chat }, { signal });

      for await (const event of events) dispatch({ kind: "chat-event", chat, event });
    } catch (cause) {
      if (signal.aborted) return;

      dispatch(
        cause instanceof ServerError && cause.code === "not_found"
          ? { kind: "chat-missing", chat, message: `Couldn't find the chat ${chat}.` }
          : { kind: "notice", tone: "error", text: reason(cause) },
      );
    }
  };

  const handlers: { readonly [K in Effect["kind"]]: (effect: Of<K>) => Promise<void> | void } = {
    follow: (effect) => follow(effect.chat),

    "new-chat"({ draft }) {
      dispatch({ kind: "blank", chat: ports.ids.chat() });

      if (draft !== "") dispatch({ kind: "edited", text: draft });
    },

    async fork({ chat, entry, draft }) {
      const id = ports.ids.chat();

      await connection.call("chats.fork", entry === null ? { chat, id } : { chat, id, entry });
      dispatch({ kind: "forked", chat: id });

      if (draft !== "") dispatch({ kind: "edited", text: draft });
    },

    async "load-chats"(effect) {
      const page = await connection.call("chats.list", { before: effect.before });

      dispatch({ kind: "chats-listed", page });
    },

    "load-turns": ({ chat, before, generation }) =>
      unlessChatMovedOn(async () => {
        const page = await connection.call("turns.list", { chat, before });

        dispatch({ kind: "turns-loaded", chat, generation, before, page });
      }),

    "load-work": ({ chat, turn, generation }) =>
      unlessChatMovedOn(async () => {
        const event = await connection.call("work.list", { chat, turn });

        dispatch({ kind: "work-event", chat, generation, turn, event });
      }),

    async "watch-work"({ chat, turn, generation }) {
      const signal = onlyStream("work");

      if (turn === null) return;

      await unlessChatMovedOn(async () => {
        const events = connection.watch("work.watch", { chat, turn }, { signal });

        for await (const event of events) {
          dispatch({ kind: "work-event", chat, generation, turn, event });
        }
      });
    },

    async "read-entry"({ chat, entry, purpose }) {
      const read = await connection.call("entries.read", { chat, entry });

      dispatch({ kind: "entry-read", chat, entry: read.entry, purpose });
    },

    async "read-calls"({ chat, entries }) {
      const read = await Promise.all(
        entries.map((entry) =>
          connection.call("entries.read", { chat, entry }).then(
            (answer) => answer.entry.message.parts,
            () => [],
          ),
        ),
      );

      const calls = read
        .flat()
        .flatMap((part) =>
          part.type === "tool_call" && part.id !== undefined && part.input !== undefined
            ? [{ id: part.id, input: part.input }]
            : [],
        );

      dispatch({ kind: "calls-read", chat, calls });
    },

    async "read-whole"({ chat, entries }) {
      const texts = await Promise.all(
        entries.map((entry) =>
          connection.call("entries.read", { chat, entry }).then(
            (answer) => [{ entry, text: entryText(answer.entry) }],
            () => [],
          ),
        ),
      );

      dispatch({ kind: "whole-read", chat, texts: texts.flat() });
    },

    async "read-tree"({ chat }) {
      const tree = await connection.call("entries.list", { chat });

      dispatch({ kind: "tree-read", chat, tree });
    },

    async "list-models"() {
      const catalog = await connection.call("models.list", {});

      dispatch({ kind: "models-listed", catalog });
    },

    send({ chat, create, text, delivery }) {
      const id = outbox.send({
        chat,
        text,
        delivery,
        ...(create === null
          ? {}
          : {
              create: {
                folder: create.folder,
                ...(create.model === null ? {} : { model: create.model }),
                ...(create.thinking === null ? {} : { thinking: create.thinking }),
              },
            }),
      });

      if (create !== null) void followOnceSent(id, chat);
    },

    edit: ({ chat, entry, text }) => void outbox.edit({ chat, entry, text }),

    discard({ ids }) {
      for (const id of ids) outbox.discard(id);
    },

    async call(effect) {
      await connection.call(effect.method, effect.params);

      if (effect.done !== null) dispatch({ kind: "notice", tone: "ok", text: effect.done });

      if (effect.next !== null) run(effect.next);
    },

    async compact(effect) {
      dispatch({ kind: "notice", tone: "dim", text: "Compacting the chat…" });
      await connection.call("chats.compact", { chat: effect.chat, id: ports.ids.entry() });
      dispatch({ kind: "notice", tone: "ok", text: "Compacted the chat." });
    },

    async push(effect) {
      const pushed = await connection.call("git.push", {
        folder: effect.folder,
        id: ports.ids.push(),
      });

      const outcome = pushed.outcome ?? "unknown";
      const where = `${pushed.branch} to ${pushed.remote}`;

      dispatch({
        kind: "notice",
        tone: outcome === "pushed" || outcome === "up_to_date" ? "ok" : "error",
        text:
          outcome === "pushed"
            ? `Pushed ${where}.`
            : outcome === "up_to_date"
              ? `${pushed.remote} already has ${pushed.branch}.`
              : `The push of ${where} is ${outcome}${pushed.detail === undefined ? "." : `: ${pushed.detail}`}`,
      });
    },

    async login(effect) {
      const id = ports.ids.login();
      const signal = onlyStream("login");

      dispatch({ kind: "login-started", id, provider: effect.provider });

      const steps = connection.watch(
        "accounts.login",
        { id, provider: effect.provider, method: effect.method, browser: effect.browser },
        { signal },
      );

      for await (const step of steps) dispatch({ kind: "login-step", id, step });
    },

    async "read-skills"(effect) {
      const catalog = await connection.call("catalog.read", { folder: effect.folder });

      dispatch({ kind: "skills", folder: effect.folder, list: catalog.skills });
    },

    async "list-files"(effect) {
      const listed = await connection.call("files.list", { folder: effect.folder });

      dispatch({ kind: "files", folder: effect.folder, paths: listed.files });
    },

    async "watch-git"(effect) {
      const signal = onlyStream("git");
      const { folder } = effect;

      const events = connection.watch("git.watch", { folder }, { signal });

      for await (const event of events) dispatch({ kind: "git-event", folder, event });
    },

    async pair({ open }) {
      const signal = onlyStream("pair");

      if (!open) return;
      let opened: Result<"server.pairing.open">;

      try {
        opened = await connection.call("server.pairing.open", {});
      } catch (cause) {
        dispatch({ kind: "pair-failed", text: reason(cause) });

        return;
      }

      if (signal.aborted) {
        await connection.call("server.pairing.close", {});

        return;
      }

      dispatch({ kind: "pair-opened", qr: opened.qr });

      for await (const pairing of connection.watch("server.pairing.watch", {}, { signal })) {
        dispatch({ kind: "pairing", pairing });
      }
    },

    async "watch-remote"(effect) {
      const signal = onlyStream("remote");

      if (!effect.open) return;

      const events = connection.watch("server.tailscale.watch", {}, { signal });

      for await (const status of events) dispatch({ kind: "remote", status });
    },

    async "load-changes"(effect) {
      const { files } = await connection.call("git.changes", {
        folder: effect.folder,
        old: effect.old,
        new: effect.new,
      });

      dispatch({ kind: "changes-loaded", run: effect.run, files });
    },

    async "load-patch"(effect) {
      const { folder, old, path } = effect;

      const { patches } = await connection.call("git.patches", {
        folder,
        old,
        new: effect.new,
        paths: [path],
      });

      const patch = patches[0]?.patch;

      if (patch !== undefined) {
        dispatch({ kind: "text-loaded", title: path, text: patch, diff: true });

        return;
      }
      const sides = await connection.call("git.file", {
        folder,
        old,
        new: effect.new,
        path,
      });
      const side = sides.new ?? sides.old;

      dispatch({
        kind: "text-loaded",
        title: path,
        diff: false,
        text:
          side === undefined
            ? "The file doesn't differ between the two states."
            : side.binary === true
              ? "A binary file."
              : `${side.text ?? ""}${side.truncated === true ? "\n… cut here: the file is longer than the server sends." : ""}`,
      });
    },

    async "load-refs"(effect) {
      const refs = await connection.call("git.refs", { folder: effect.folder });

      dispatch({ kind: "refs-loaded", folder: effect.folder, refs });
    },

    async search(effect) {
      const signal = onlyStream("search");
      const { folder, query } = effect;

      const hits = connection.watch("files.search", { folder, query, limit: 200 }, { signal });

      try {
        for await (const hit of hits) {
          dispatch({
            kind: "search-matches",
            query,
            matches: hit.matches.map((match) => ({
              path: hit.path,
              line: match.line,
              text: match.text,
            })),
          });
        }
      } finally {
        if (!signal.aborted) dispatch({ kind: "search-done", query });
      }
    },

    composer: (effect) => ports.composer.current()?.(effect.op),
    scroll: (effect) => ports.scroll.current()?.(effect.to),
    copy: (effect) => ports.terminal.copy(effect.text),
    "open-url": (effect) => ports.terminal.open(effect.url),
    notify: (effect) => ports.terminal.notify(effect.title, effect.body),

    async editor(effect) {
      const text = await ports.terminal.edit(effect.text);

      if (text !== null) dispatch({ kind: "edited", text });
    },

    exit: (effect) => exit.resolve(effect.code),
  };

  const run = <K extends Effect["kind"]>(effect: Of<K>): void => {
    try {
      const pending = handlers[effect.kind](effect);

      if (pending instanceof Promise) pending.catch(failed);
    } catch (cause) {
      failed(cause);
    }
  };

  const watchChats = async (): Promise<void> => {
    const events = connection.watch("chats.watch", {}, { signal: life.signal });

    for await (const event of events) dispatch({ kind: "chats-event", event });
  };

  const watchActivity = async (): Promise<void> => {
    for await (const { records } of connection.watch(
      "activity.watch",
      {},
      { signal: life.signal },
    )) {
      dispatch({ kind: "activity", records });
    }
  };

  const watchModels = async (): Promise<void> => {
    for await (const glance of connection.watch("models.watch", {}, { signal: life.signal })) {
      dispatch({ kind: "models", glance });
    }
  };

  return {
    start(chat) {
      const report = (): void => {
        dispatch({ kind: "connection", state: connection.state.get() });
      };
      const unsent = (): void => dispatch({ kind: "outbox", unsent: outbox.get() });

      report();
      unsent();
      const stopReporting = connection.state.subscribe(report);
      const stopUnsent = outbox.subscribe(unsent);

      life.signal.addEventListener(
        "abort",
        () => {
          stopReporting();
          stopUnsent();
        },
        { once: true },
      );
      watchChats().catch(failed);
      watchModels().catch(failed);
      watchActivity().catch(failed);

      if (chat !== null) void follow(chat);
    },
    run,
    exited: exit.promise,
    dispose() {
      life.abort();
    },
  };
}
