import type { Connection, NewFile } from "@nyte-ai/sdk/connect";
import type { IdChat, IdEntry, Result } from "@nyte-ai/sdk/server";
import { first, ServerError } from "@nyte-ai/sdk/server";
import { entryText } from "@nyte-ai/sdk/view";
import type { Effect, RepliedCall } from "../model/effect.ts";
import { CHAT_PAGE } from "../model/state.ts";
import type { Fact, Msg } from "../model/msg.ts";
import type { Ports } from "./ports.ts";

export interface Runner {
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

async function callReply(connection: Connection, effect: RepliedCall): Promise<Fact> {
  const rpc = connection.call.bind(connection);

  switch (effect.method) {
    case "work.list":
      return {
        kind: "work-event",
        chat: effect.params.chat,
        turn: effect.params.turn,
        generation: effect.reply.generation,
        event: await rpc(effect.method, effect.params),
      };
    case "turns.list":
      return { ...effect, kind: "replied", result: await rpc(effect.method, effect.params) };
    case "entries.read":
      return { ...effect, kind: "replied", result: await rpc(effect.method, effect.params) };
    case "entries.list":
      return { ...effect, kind: "replied", result: await rpc(effect.method, effect.params) };
    case "catalog.watch":
      return {
        ...effect,
        kind: "replied",
        result: await first(connection, effect.method, effect.params),
      };
    case "files.watch":
      return {
        ...effect,
        kind: "replied",
        result: await first(connection, effect.method, effect.params),
      };
    case "git.changes":
      return { ...effect, kind: "replied", result: await rpc(effect.method, effect.params) };
    case "git.refs":
      return { ...effect, kind: "replied", result: await rpc(effect.method, effect.params) };
    case "runs.stop":
      return { ...effect, kind: "replied", result: await rpc(effect.method, effect.params) };
    case "models.refresh":
      return { ...effect, kind: "replied", result: await rpc(effect.method, effect.params) };
    default: {
      const _exhaustive: never = effect;

      return _exhaustive;
    }
  }
}

export function createRunner(ports: Ports, dispatch: (msg: Msg) => void): Runner {
  const { connection } = ports;
  const { outbox } = connection;
  const life = new AbortController();
  const exit = Promise.withResolvers<number>();
  const scopes = new Map<
    string,
    { readonly controller: AbortController; readonly unbind: () => void }
  >();

  const onlyStream = (name: string): AbortSignal => {
    const prior = scopes.get(name);

    if (prior !== undefined) {
      prior.unbind();
      prior.controller.abort();
    }
    const controller = new AbortController();
    const abort = (): void => controller.abort();

    life.signal.addEventListener("abort", abort, { once: true });
    scopes.set(name, {
      controller,
      unbind: () => life.signal.removeEventListener("abort", abort),
    });

    return controller.signal;
  };

  const failed = (cause: unknown): void => {
    if (life.signal.aborted || connection.state.get().kind === "refused") return;
    dispatch({ kind: "notice", tone: "error", text: reason(cause) });
  };
  let sending: Promise<void> = Promise.resolve();
  let joining: AbortController | null = null;

  const followOnceSent = async (id: IdEntry, chat: IdChat): Promise<void> => {
    const sent = await new Promise<boolean>((settled) => {
      let done = false;
      const finish = (value: boolean): void => {
        if (done) return;
        done = true;
        settled(value);
      };
      const check = (): boolean => {
        const state = outbox.get().find((one) => one.id === id)?.state;

        if (state === "sending") return false;
        finish(state === "sent");

        return true;
      };

      if (check()) return;
      const onAbort = (): void => {
        leave();
        finish(false);
      };
      const leave = outbox.subscribe(() => {
        if (check()) {
          life.signal.removeEventListener("abort", onAbort);
          leave();
        }
      });

      life.signal.addEventListener("abort", onAbort, { once: true });
    });

    if (sent && !life.signal.aborted) dispatch({ kind: "chat-created", chat });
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

  const queueSend = (
    chat: IdChat,
    create: Of<"send">["create"],
    text: string,
    delivery: Of<"send">["delivery"],
    files: readonly NewFile[],
  ): void => {
    const id = outbox.send({
      chat,
      text,
      delivery,
      ...(files.length === 0 ? {} : { files }),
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

    "watch-chats": ({ limit }) => watchChats(limit),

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

    async "read-whole"({ chat, entries }) {
      const texts = await Promise.all(
        entries.map((entry) =>
          connection.call("entries.read", { chat, entry }).then(
            (answer) => [{ entry, text: entryText(answer.entry, undefined) }],
            () => [],
          ),
        ),
      );

      dispatch({ kind: "whole-read", chat, texts: texts.flat() });
    },

    send({ chat, create, text, delivery }) {
      const { remote } = ports;

      if (remote === null) {
        queueSend(chat, create, text, delivery, []);

        return;
      }

      sending = sending
        .then(async () => {
          if (life.signal.aborted) return;
          const { files, refused } = await remote.attachments(text);

          if (life.signal.aborted) return;
          if (refused === null) queueSend(chat, create, text, delivery, files);
          else dispatch({ kind: "send-refused", chat, text, reason: refused });
        })
        .catch(failed);
    },

    edit: ({ chat, entry, text }) => void outbox.edit({ chat, entry, text }),

    discard({ ids }) {
      for (const id of ids) outbox.discard(id);
    },

    async call(effect) {
      if (effect.reply === undefined) {
        await connection.call(effect.method, effect.params);

        if (effect.done !== null) dispatch({ kind: "notice", tone: "ok", text: effect.done });

        return;
      }

      const send = async (): Promise<void> => dispatch(await callReply(connection, effect));

      if (effect.method === "turns.list" || effect.method === "work.list") {
        await unlessChatMovedOn(send);
      } else {
        await send();
      }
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

      dispatch({ kind: "pair-opened", qr: opened.qr, link: opened.link });

      for await (const pairing of connection.watch("server.pairing.watch", {}, { signal })) {
        dispatch({ kind: "pairing", pairing });
      }
    },

    async "watch-remote"(effect) {
      const signal = onlyStream("remote");

      if (!effect.open) return;

      const group = new AbortController();
      const abortGroup = (): void => group.abort();

      signal.addEventListener("abort", abortGroup, { once: true });

      const watchPairings = async (): Promise<void> => {
        for await (const pairing of connection.watch(
          "server.pairing.watch",
          {},
          { signal: group.signal },
        )) {
          dispatch({ kind: "pairing", pairing });
        }
      };
      const watchTailscale = async (): Promise<void> => {
        for await (const status of connection.watch(
          "server.tailscale.watch",
          {},
          { signal: group.signal },
        )) {
          dispatch({ kind: "remote", status });
        }
      };

      try {
        await Promise.all([
          watchPairings().catch((cause: unknown) => {
            group.abort();
            throw cause;
          }),
          watchTailscale().catch((cause: unknown) => {
            group.abort();
            throw cause;
          }),
        ]);
      } finally {
        signal.removeEventListener("abort", abortGroup);
      }
    },

    async join({ link }) {
      const { remote } = ports;

      if (remote === null || life.signal.aborted) return;
      joining?.abort();
      const asking = new AbortController();

      joining = asking;
      const outcome = await remote.join(
        link,
        {
          host: (name) => {
            if (!asking.signal.aborted && !life.signal.aborted) {
              dispatch({ kind: "join-host", name });
            }
          },
          code: (code) => {
            if (!asking.signal.aborted && !life.signal.aborted) {
              dispatch({ kind: "join-code", code });
            }
          },
        },
        asking.signal,
      );

      if (joining === asking) joining = null;
      if (asking.signal.aborted || life.signal.aborted) return;

      if (outcome.kind === "paired") remote.rejoin(outcome.host);
      else if (outcome.kind === "failed") dispatch({ kind: "join-failed", text: outcome.text });
    },

    "join-cancel": () => joining?.abort(),

    async "resolve-folder"({ cwd, serverHome }) {
      const { remote } = ports;

      if (remote === null) return;
      const folder = await remote.startFolder(cwd, serverHome);

      if (!life.signal.aborted) dispatch({ kind: "folder-resolved", folder });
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
    async "open-url"(effect) {
      const ready = await ports.remote?.ensureCallback(effect.url);

      if (ready === false) {
        dispatch({
          kind: "notice",
          tone: "error",
          text: "Another app on this Mac is using the sign-in callback port. Free it and try signing in again.",
        });

        return;
      }

      ports.terminal.open(effect.url);
    },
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

  const watchChats = async (limit: number): Promise<void> => {
    const signal = onlyStream("chats");
    const events = connection.watch("chats.watch", { limit }, { signal });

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
    for await (const view of connection.watch("models.watch", {}, { signal: life.signal })) {
      dispatch({ kind: "models", view });
    }
  };

  const watchSettings = async (): Promise<void> => {
    for await (const { settings } of connection.watch(
      "settings.watch",
      {},
      { signal: life.signal },
    )) {
      dispatch({ kind: "settings", settings });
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
      watchChats(CHAT_PAGE).catch(failed);
      watchModels().catch(failed);
      watchSettings().catch(failed);
      watchActivity().catch(failed);

      if (chat !== null) void follow(chat);
    },
    run,
    exited: exit.promise,
    dispose() {
      joining?.abort();
      joining = null;
      life.abort();
    },
  };
}
