import type { IdChat } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Effect } from "../model/effect.ts";
import type { Msg } from "../model/msg.ts";
import type { Ports } from "./ports.ts";

export interface Runner {
  /** Starts what runs for as long as the app does: the link's state, the chat list and the first chat. */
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
  const { link } = ports;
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

  const follow = async (chat: IdChat): Promise<void> => {
    const signal = onlyStream("chat");

    try {
      const events = link.follow("chats.watch", () => ({ chat }), signal);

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

    "new-chat": () => dispatch({ kind: "blank", chat: ports.ids.chat() }),

    async "load-chats"(effect) {
      const page = await link.call("chats.list", { before: effect.before });

      dispatch({ kind: "chats-listed", page });
    },

    "load-turns": ({ chat, before, generation }) =>
      unlessChatMovedOn(async () => {
        const page = await link.call("chats.turns", { chat, before });

        dispatch({ kind: "turns-loaded", chat, generation, before, page });
      }),

    "load-work": ({ chat, turn, generation }) =>
      unlessChatMovedOn(async () => {
        const event = await link.call("chats.work", { chat, turn });

        dispatch({ kind: "work-event", chat, generation, turn, event });
      }),

    async "watch-work"({ chat, turn, generation }) {
      const signal = onlyStream("work");

      if (turn === null) return;

      await unlessChatMovedOn(async () => {
        const events = link.follow("chats.watch_work", () => ({ chat, turn }), signal);

        for await (const event of events) {
          dispatch({ kind: "work-event", chat, generation, turn, event });
        }
      });
    },

    async "read-entry"({ chat, entry, purpose }) {
      const read = await link.call("chats.entry", { chat, entry });

      dispatch({ kind: "entry-read", chat, entry: read.entry, purpose });
    },

    async "read-tree"({ chat }) {
      const tree = await link.call("chats.tree", { chat });

      dispatch({ kind: "tree-read", chat, tree });
    },

    async "list-models"() {
      const catalog = await link.call("models.list", {});

      dispatch({ kind: "models-listed", catalog });
    },

    async send(effect) {
      const settle = (failure: string | null): void =>
        dispatch({
          kind: "settled",
          seq: effect.seq,
          chat: effect.chat,
          text: effect.text,
          failure,
        });

      try {
        if (effect.create !== null) {
          await link.call(
            "chats.create",
            {
              id: effect.chat,
              folder: effect.create.folder,
              ...(effect.create.model === null ? {} : { model: effect.create.model }),
              ...(effect.create.thinking === null ? {} : { thinking: effect.create.thinking }),
            },
            { resend: true },
          );
          void follow(effect.chat);
        }

        await link.call(
          "chats.send",
          {
            chat: effect.chat,
            id: ports.ids.entry(),
            text: effect.text,
            delivery: effect.delivery,
          },
          { resend: true },
        );
        settle(null);
      } catch (cause) {
        settle(reason(cause));
      }
    },

    async edit(effect) {
      const settle = (failure: string | null): void =>
        dispatch({
          kind: "settled",
          seq: effect.seq,
          chat: effect.chat,
          text: effect.text,
          failure,
        });

      await link
        .call(
          "chats.edit",
          { chat: effect.chat, id: ports.ids.entry(), entry: effect.entry, text: effect.text },
          { resend: true },
        )
        .then(
          () => settle(null),
          (cause: unknown) => settle(reason(cause)),
        );
    },

    async call(effect) {
      await link.call(effect.method, effect.params);

      if (effect.done !== null) dispatch({ kind: "notice", tone: "ok", text: effect.done });

      if (effect.next !== null) run(effect.next);
    },

    async push(effect) {
      const pushed = await link.call(
        "git.push",
        { folder: effect.folder, id: ports.ids.push() },
        { resend: true },
      );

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

      const steps = link.follow(
        "accounts.login",
        () => ({ id, provider: effect.provider, method: effect.method, browser: effect.browser }),
        signal,
      );

      for await (const step of steps) dispatch({ kind: "login-step", id, step });
    },

    async "list-files"(effect) {
      const listed = await link.call("files.list", { folder: effect.folder });

      dispatch({
        kind: "files",
        folder: effect.folder,
        paths: listed.files.filter((path) => !path.endsWith("/")),
      });
    },

    async "watch-git"(effect) {
      const signal = onlyStream("git");
      const { folder } = effect;

      const events = link.follow(
        "git.watch",
        (after) => (after === undefined ? { folder } : { folder, after }),
        signal,
      );

      for await (const event of events) dispatch({ kind: "git-event", folder, event });
    },

    async "watch-remote"(effect) {
      const signal = onlyStream("remote");

      if (!effect.open) return;

      const events = link.follow("server.tailscale.watch", () => ({}), signal);

      for await (const status of events) dispatch({ kind: "remote", status });
    },

    async "load-changes"(effect) {
      const { files } = await link.call("git.changes", {
        folder: effect.folder,
        old: effect.old,
        new: effect.new,
      });

      dispatch({ kind: "changes-loaded", run: effect.run, files });
    },

    async "load-patch"(effect) {
      const { folder, old, path } = effect;

      const { patches } = await link.call("git.patches", {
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
      const sides = await link.call("git.file", {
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
      const refs = await link.call("git.refs", { folder: effect.folder });

      dispatch({ kind: "refs-loaded", folder: effect.folder, refs });
    },

    async search(effect) {
      const signal = onlyStream("search");
      const { folder, query } = effect;

      const hits = link.follow("files.search", () => ({ folder, query, limit: 200 }), signal);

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

    async restore(effect) {
      const result = await link.call("git.restore", {
        folder: effect.folder,
        to: effect.to,
        ...(effect.from === null ? {} : { from: effect.from }),
      });

      dispatch({ kind: "restored", run: effect.run, result, undo: effect.undo });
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
    const events = link.follow("chats.watch_list", () => ({}), life.signal);

    for await (const event of events) dispatch({ kind: "chats-event", event });
  };

  const watchModels = async (): Promise<void> => {
    for await (const glance of link.follow("models.watch", () => ({}), life.signal)) {
      dispatch({ kind: "models", glance });
    }
  };

  return {
    start(chat) {
      dispatch({ kind: "link", state: link.state() });

      const stop = link.onState((state) => dispatch({ kind: "link", state }));

      life.signal.addEventListener("abort", stop, { once: true });
      watchChats().catch(failed);
      watchModels().catch(failed);

      if (chat !== null) void follow(chat);
    },
    run,
    exited: exit.promise,
    dispose() {
      life.abort();
    },
  };
}
